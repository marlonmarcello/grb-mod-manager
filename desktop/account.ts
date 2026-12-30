import { safeStorage } from 'electron'
import { join } from 'node:path'
import { readFile, rm } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { save } from './deployment'
import { stat } from './paths'
import { Nexus } from './nexus'

export class Account {
  client = new Nexus('')
  premium?: boolean
  error?: string
  private path: string
  constructor(home: string) {
    this.path = join(home, 'nexus.json')
  }
  async init() {
    if (!(await stat(this.path))) return
    try {
      const { cipher } = JSON.parse(await readFile(this.path, 'utf8'))
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))
      this.client = new Nexus(decrypted.result)
      if (decrypted.shouldReEncrypt) await this.encrypt(decrypted.result)
    } catch {
      this.error = 'Windows could not unlock the saved key. Reconnect or remove it.'
    }
  }
  private async encrypt(value: string) {
    if (!(await safeStorage.isAsyncEncryptionAvailable()))
      throw Error('Windows encryption is unavailable. The key was not saved.')
    const cipher = (await safeStorage.encryptStringAsync(value)).toString('base64')
    await save(this.path, { cipher })
  }
  async connect(value: string) {
    const key = value.trim()
    if (!key || /[\s\x00-\x1f]/.test(key) || key.length > 4096)
      throw Error('Enter a valid Nexus personal API key.')
    const candidate = new Nexus(key)
    const premium = await candidate.validate()
    await this.encrypt(key)
    this.client = candidate
    this.premium = premium
    this.error = undefined
  }
  async importKey(path: string) {
    if (((await stat(path))?.size || 0) > 65536) throw Error('Choose a small .env file.')
    const values = parseEnv(await readFile(path, 'utf8'))
    if (!values.NEXUS_API_KEY) throw Error('The selected file does not contain NEXUS_API_KEY.')
    await this.connect(values.NEXUS_API_KEY)
  }
  async test() {
    this.premium = await this.client.validate()
    this.error = undefined
  }
  async remove() {
    await rm(this.path, { force: true })
    this.client = new Nexus('')
    this.premium = undefined
    this.error = undefined
  }
}
