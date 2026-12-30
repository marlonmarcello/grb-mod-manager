import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { dirname, join, isAbsolute } from 'node:path'
import { mkdir, readFile, realpath, rename, rm } from 'node:fs/promises'
import { major, prerelease } from 'semver'
import type { UpdateState, UpdateCommand } from './api'
import { assetName, releaseRoot, checkReleases, downloadInstaller } from './releases'
import { save } from './deployment'
import { stat } from './paths'
import { idle } from './automatic'

const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
// Stable NSIS GUID in package.json. A portable copy may live alongside an installed copy.
export const installGuid = '58dd6f09-5e98-483c-9159-a03e6079baa9'
async function installedHere() {
  const directory = await realpath(dirname(process.execPath))
  if (!(await stat(join(directory, 'Uninstall GRB Mod Manager.exe')))?.isFile()) return false
  const { stdout } = await promisify(execFile)(
    join(system, 'reg.exe'),
    ['query', 'HKCU\\Software\\' + installGuid, '/v', 'InstallLocation', '/reg:64'],
    { windowsHide: true, timeout: 5000 },
  )
  const path = stdout.match(/^\s*InstallLocation\s+REG_SZ[ \t]+(.+)$/im)?.[1].trim()
  return !!path && isAbsolute(path) && (await realpath(path)).toLowerCase() === directory.toLowerCase()
}

async function launch(file: string, digest: string) {
  // Only execute the bundled helper. It pins the file and its parent directories
  // and checks the signed digest again before starting NSIS, without elevation.
  const script = await readFile(join(process.resourcesPath, 'update-installer.ps1'), 'utf8')
  const child = spawn(
    join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      cwd: system,
      env: { ...process.env, GRB_UPDATE_FILE: file, GRB_UPDATE_DIGEST: digest },
    },
  )
  const output = createInterface({ input: child.stdout })
  try {
    return await new Promise<string>((resolve, reject) => {
      child.once('error', reject)
      output.once('line', resolve)
      output.once('close', () => reject(Error('Windows could not start the verified installer.')))
    })
  } finally {
    output.close()
    child.stdout.destroy()
    child.unref()
  }
}
const defaults = { check: checkReleases, download: downloadInstaller, installed: installedHere, launch, idle }
export class AppUpdates {
  private state: UpdateState
  private digest?: string
  private installer: string
  private prefs: string
  private running = false
  constructor(
    version: string,
    private folder: string,
    enabled: boolean,
    private notify: (s: UpdateState) => void,
    private open: (url: string) => Promise<void>,
    private services = defaults,
  ) {
    this.state = {
      version,
      enabled,
      installed: false,
      status: 'idle',
      automatic: true,
      previews: major(version) === 0 || !!prerelease(version),
    }
    this.installer = join(folder, 'installer.exe')
    this.prefs = join(folder, 'preferences.json')
  }
  async init() {
    if (!this.state.enabled) return
    this.state.installed = await this.services.installed().catch(() => false)
    try {
      const values = JSON.parse(await readFile(this.prefs, 'utf8'))
      if (typeof values.automatic === 'boolean') this.state.automatic = values.automatic
      if (typeof values.previews === 'boolean') this.state.previews = values.previews
    } catch {
      /* First start or unreadable preferences. */
    }
    for (const path of [this.installer, this.installer + '.part'])
      await rm(path, { force: true }).catch(() => {})
  }
  get snapshot() {
    return this.state
  }
  private set(fields: Partial<UpdateState>) {
    this.state = { ...this.state, error: undefined, ...fields }
    this.notify(this.state)
  }
  async command(action: UpdateCommand, value?: boolean): Promise<UpdateState> {
    if (action === 'state') return this.state
    if (!this.state.enabled) throw Error('Updates are disabled in development.')
    if (this.running || this.state.status === 'installing')
      throw Error('An update operation is already in progress.')
    this.running = true
    try {
      await this.run(action, value)
      return this.state
    } finally {
      this.running = false
    }
  }
  private async run(action: UpdateCommand, value?: boolean): Promise<void> {
    const { version, previews, installed, status, release } = this.state
    if (action === 'automatic' || action === 'previews') {
      if (typeof value !== 'boolean') throw Error('Invalid preference.')
      const prefs = { previews, automatic: this.state.automatic, [action]: value }
      await mkdir(this.folder, { recursive: true })
      await save(this.prefs, prefs)
      if (action === 'automatic') return this.set(prefs)
      this.digest = undefined
      this.set({ ...prefs, status: 'idle', release: undefined })
      return this.run('check')
    }
    if (action === 'check') {
      if (status === 'ready') return
      this.set({ status: 'checking' })
      try {
        const next = await this.services.check(version, previews, installed)
        this.set({ status: next ? 'available' : 'current', release: next })
      } catch {
        this.set({
          status: release ? 'available' : 'idle',
          error: 'Could not check GitHub for updates. Try again later.',
        })
      }
      return
    }
    if (!release) throw Error('Check for a new release first.')
    const tag = '/v' + release.version
    if (action === 'release') return this.open(releaseRoot + '/tag' + tag)
    if (action === 'portable' && !installed)
      return this.open(releaseRoot + '/download' + tag + '/' + assetName(release.version, false))
    if (!installed || !release.attested) throw Error('This release requires a manual download.')
    if (action === 'download' && status === 'available') {
      this.set({ status: 'downloading', percent: 0 })
      const partial = this.installer + '.part'
      this.digest = undefined
      try {
        await mkdir(this.folder, { recursive: true })
        await rm(partial, { force: true })
        const digest = await this.services.download(
          release,
          join(this.folder, 'sigstore'),
          partial,
          (percent) => this.set({ percent }),
        )
        await rename(partial, this.installer)
        this.digest = digest
        this.set({ status: 'ready', percent: 100 })
      } catch {
        await rm(partial, { force: true }).catch(() => {})
        this.set({
          status: 'available',
          percent: undefined,
          error:
            'Download or verification failed. No update was installed. Try again or check the release on GitHub.',
        })
      }
      return
    }
    if (action === 'install' && status === 'ready' && this.digest) {
      await this.services.idle()
      if (!(await this.services.installed()))
        throw Error('Installation location changed. Restart the manager.')
      this.set({ status: 'installing' })
      const result = await this.services.launch(this.installer, this.digest).catch(() => 'failed')
      if (result === 'started') return
      this.digest = undefined
      this.set({
        status: 'available',
        error:
          result === 'changed'
            ? 'The installer changed after verification. Download it again.'
            : 'Windows could not start the installer. Please retry.',
      })
      return
    }
    throw Error('Invalid update action.')
  }
}
