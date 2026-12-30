import { createReadStream, constants } from 'node:fs'
import { copyFile, mkdir, open, readFile, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { stat } from './paths'

export const archives = ['DataPC.forge', 'DataPC_patch_01.forge'] as const
export const resources = 'DataPC_Resources_patch_01.forge'
export const managed = [...archives, resources] as const
export type Digests = Record<string, string>
export function validArchiveSet(names: readonly string[]) {
  const unique = new Set(names)
  if (unique.size !== names.length || names.some((name) => !managed.some((n) => n === name))) return false
  return unique.has(archives[1]) || (names.length === 1 && unique.has(resources))
}
const validHash = (value: unknown) => typeof value === 'string' && /^[0-9A-F]{64}$/.test(value)
function validSet(files: Digests, expected: Digests = files) {
  return (
    !!files &&
    typeof files === 'object' &&
    Object.keys(files).length === Object.keys(expected).length &&
    validArchiveSet(Object.keys(files)) &&
    Object.keys(files).every((name) => Object.hasOwn(expected, name) && validHash(files[name]))
  )
}
export function subset(files: Digests, names: readonly string[]): Digests {
  return Object.fromEntries(names.map((name) => [name, files[name]]))
}
interface Receipt {
  id: string
  game: string
  original: Digests
  modded: Digests
  mods?: string[] // Absent on the original, UE-only receipt.
  before?: Digests // Previous profile, only while a change is in progress.
  phase: 'installing' | 'installed' | 'restoring' | 'restored'
}

export async function hash(path: string) {
  const info = await stat(path)
  if (!info?.isFile() || info.nlink !== 1) throw Error('Expected a regular, unlinked file at ' + path)
  const digest = createHash('sha256')
  for await (const part of createReadStream(path)) digest.update(part)
  return digest.digest('hex').toUpperCase()
}

export async function save(path: string, data: object) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(data, null, 2), { flush: true, flag: 'wx' })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export async function cloneChecked(from: string, to: string, digest: string) {
  const info = await stat(from)
  if (!info?.isFile()) throw Error('Missing source file ' + from)
  await copyFile(from, to, constants.COPYFILE_EXCL)
  const file = await open(to, 'r+')
  try {
    await file.sync()
  } finally {
    await file.close()
  }
  if ((await hash(to)) !== digest)
    throw Error('The copy failed verification. Check drive space and try again.')
  await utimes(to, info.atime, info.mtime)
}

// The only code that replaces game files. Persist the recovery record before the
// first rename. A switch can include the previous profile, the new profile and originals.
export class Deployment {
  private get journal() {
    return join(this.home, 'deployment.json')
  }
  constructor(
    readonly home: string,
    private idle: () => Promise<void>,
    private swap = rename,
    private originals = join(home, 'Originals'),
  ) {}
  get backup() {
    return this.originals
  }

  async read(): Promise<Receipt | undefined> {
    if (!(await stat(this.journal))) return
    const r: Receipt = JSON.parse(await readFile(this.journal, 'utf8'))
    if (
      !/^[0-9a-f-]{36}$/.test(r.id) ||
      !r.game ||
      !isAbsolute(r.game) ||
      !['installing', 'installed', 'restoring', 'restored'].includes(r.phase) ||
      !validSet(r.original) ||
      !validSet(r.modded, r.original) ||
      (r.before !== undefined && (!validSet(r.before, r.original) || r.phase === 'installed')) ||
      (r.mods === undefined
        ? !Object.hasOwn(r.original, archives[0]) || Object.hasOwn(r.original, resources)
        : !Array.isArray(r.mods) ||
          !r.mods.length ||
          !r.mods.every(validHash) ||
          new Set(r.mods).size !== r.mods.length)
    )
      throw Error('Invalid recovery record. Keep the originals at ' + this.backup)
    return r
  }

  async verify(game: string, expected: Digests) {
    if (!(await stat(game))?.isDirectory()) throw Error('Missing folder ' + game)
    for (const name of Object.keys(expected)) {
      if ((await hash(join(game, name))) !== expected[name])
        throw Error(name + ' differs from the expected version. No unknown edits will be overwritten.')
    }
  }

  async backupOriginals(game: string, original: Digests) {
    await mkdir(this.backup, { recursive: true })
    if (!(await stat(this.backup))?.isDirectory()) throw Error('Backup location is unavailable.')
    for (const name of Object.keys(original)) {
      const dest = join(this.backup, name)
      if (await stat(dest)) continue
      const temp = dest + '.' + randomUUID() + '.tmp'
      try {
        await cloneChecked(join(game, name), temp, original[name])
        await rename(temp, dest)
      } finally {
        await rm(temp, { force: true })
      }
    }
    await this.verify(this.backup, original)
  }

  private async replace(record: Receipt, source: string, restore: boolean) {
    const { game, original, modded } = record
    if (!(await stat(game))?.isDirectory() || !(await stat(source))?.isDirectory())
      throw Error('Game or backup folder unavailable.')
    const want = restore ? original : modded
    const previous = record.before ?? original
    if ((await realpath(game)) !== game)
      throw Error('Game folder moved or redirected. Check the original location.')
    const pending = []
    const stale: string[] = []
    for (const name of Object.keys(original)) {
      const path = join(game, name)
      const actual = await hash(path)
      // An interrupted install can leave a staged sibling beside an untouched
      // original. Clean it only when the receipt and its content both match.
      let tmp = join(game, '.grb-' + record.id + '-' + name + '.tmp')
      if (await stat(tmp)) {
        const digest = await hash(tmp)
        if (digest === original[name] || digest === modded[name] || digest === previous[name]) stale.push(tmp)
        else tmp = join(game, '.grb-' + randomUUID() + '-' + name + '.tmp')
      }
      if (restore && actual === original[name]) continue
      if (restore ? actual !== modded[name] && actual !== previous[name] : actual !== previous[name])
        throw Error(name + ' was changed outside the manager. Operation stopped to preserve your files.')
      if (actual !== want[name]) pending.push({ name, path, tmp, actual })
    }
    for (const tmp of stale) await rm(tmp)
    const temps: string[] = []
    try {
      for (const { name, tmp } of pending) {
        temps.push(tmp)
        const folder = want[name] === original[name] ? this.backup : source
        await cloneChecked(join(folder, name), tmp, want[name])
      }
      for (const { name, path, tmp, actual } of pending) {
        if ((await hash(path)) !== actual) throw Error(name + ' changed during preparation.')
        await this.idle()
        await this.swap(tmp, path)
      }
      await this.verify(game, want)
    } finally {
      for (const temp of temps) await rm(temp, { force: true })
    }
  }

  async install(game: string, candidate: string, original: Digests, modded: Digests, mods?: string[]) {
    const previous = await this.read()
    const active = previous && previous.phase !== 'restored' ? previous : undefined
    if (active && (!mods || active.phase !== 'installed' || active.game !== game))
      throw Error('Restore the previous installation first.')
    if (
      !validSet(original) ||
      !validSet(modded, original) ||
      Object.keys(original).some((n) => original[n] === modded[n]) ||
      (mods
        ? !mods.length || !mods.every(validHash) || new Set(mods).size !== mods.length
        : !original[archives[0]] || original[resources])
    )
      throw Error('Incomplete mod build.')
    if (active && Object.keys(original).some((n) => active.original[n] && active.original[n] !== original[n]))
      throw Error('Original game version changed.')
    // Keep every affected file in the transaction, including files retiring to vanilla.
    // Only the new selection remains in the committed receipt.
    const originals = { ...active?.original, ...original }
    const before = { ...originals, ...active?.modded }
    await this.idle()
    await this.verify(this.backup, originals)
    await this.verify(game, before)
    const record: Receipt = {
      game: resolve(game),
      id: randomUUID(),
      mods,
      original: originals,
      before,
      modded: { ...originals, ...modded },
      phase: 'installing',
    }
    await save(this.journal, record)
    try {
      await this.replace(record, candidate, false)
      await save(this.journal, {
        game: record.game,
        id: record.id,
        mods,
        original,
        modded,
        phase: 'installed',
      })
    } catch (e) {
      // Failures before the first swap leave an existing profile intact.
      if (
        active &&
        (await this.verify(game, before).then(
          () => true,
          () => false,
        ))
      ) {
        await save(this.journal, active)
        throw e
      }
      try {
        await this.restore()
      } catch (rollback) {
        throw Error(
          'Installation interrupted. Close the game and use Restore before playing. ' + String(rollback),
        )
      }
      throw Error('The original archives are in place. ' + String(e))
    }
  }

  async restore() {
    const record = await this.read()
    if (!record || record.phase === 'restored') throw Error('Nothing to restore.')
    await this.idle()
    await this.verify(this.backup, record.original)
    await save(this.journal, { ...record, phase: 'restoring' })
    await this.replace(record, this.backup, true)
    await save(this.journal, { ...record, phase: 'restored' })
  }

  async markRestored(game: string) {
    const record = await this.read()
    if (!record || record.phase === 'restored') return
    if (record.game !== game) throw Error('This recovery record belongs to a different game folder.')
    await this.verify(game, record.original)
    await save(this.journal, { ...record, phase: 'restored' })
  }
}
