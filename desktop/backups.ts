import { rmdir, mkdir, readFile, readdir, realpath, rename, rm, statfs, unlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeSegment, stat } from './paths'
import { archives, hash, save, cloneChecked, managed, subset, validArchiveSet } from './deployment'
import { Automatic, baseline, idle } from './automatic'
import type { BackupInfo } from './api'

interface Manifest {
  id: string
  game: string
  exe: string
  date: string
  entries: { name: string; digest: string; size: number }[]
}
interface Plan {
  game: string
  id: string
  before: Record<string, string | null>
  manifest: string
  bytes: number
}
const validId = /^GRB-full-[0-9a-f-]{36}$/
const validHash = /^[A-F0-9]{64}$/
const matches = (n: string) => /^[^\\/]+\.forge$/i.test(n)
const sha = async (path: string) => ((await stat(path)) ? hash(path) : null)
export async function free(path: string) {
  const disk = await statfs(path)
  return disk.bsize * disk.bavail
}
async function inventory(game: string) {
  const entries = []
  for (const name of (await readdir(game)).filter(matches).sort()) {
    const info = await stat(join(game, safeSegment(name)))
    if (!info?.isFile() || info.nlink !== 1) throw Error('Unsupported game file ' + name)
    entries.push({ name, size: info.size })
  }
  return entries
}
export class Backups {
  private checked = new Map<string, BackupInfo['status']>()
  private plan?: Plan
  constructor(
    private engine: Automatic,
    private root: string,
    private progress: (msg: string) => void,
  ) {}
  private get journal() {
    return join(this.engine.home, 'full-restore.json')
  }
  private get game() {
    return this.engine.game
  }
  async markOriginalsVerified(covered: string[]) {
    // A retired archive may still be in storage but wasn't part of this verification.
    const files = await this.originals().catch(() => [])
    if (files.length && files.every((name) => covered.includes(name))) this.checked.set('auto', 'verified')
    else if (this.checked.get('auto') !== 'damaged') this.checked.delete('auto')
  }
  private async dir(id: string) {
    if (!validId.test(id)) throw Error('Invalid backup ID.')
    const path = join(this.root, id)
    if (!(await stat(path))?.isDirectory() || dirname(await realpath(path)) !== (await realpath(this.root)))
      throw Error('Backup folder moved or unavailable.')
    return path
  }
  private async load(id: string) {
    const path = join(await this.dir(id), 'backup.json')
    const raw = await readFile(path, 'utf8')
    const m: Manifest = JSON.parse(raw)
    if (
      m.id !== id ||
      !validHash.test(m.exe) ||
      !Number.isFinite(Date.parse(m.date)) ||
      !m.entries.length ||
      !m.entries.every(
        (e) =>
          matches(safeSegment(e.name)) &&
          validHash.test(e.digest) &&
          Number.isSafeInteger(e.size) &&
          e.size >= 0,
      ) ||
      new Set(m.entries.map((e) => e.name.toLowerCase())).size !== m.entries.length ||
      !archives.every((n) => m.entries.some((e) => e.name === n))
    )
      throw Error('Invalid backup manifest.')
    return m
  }
  async interruption(): Promise<Plan | undefined> {
    if (!(await stat(this.journal))) return
    const r: Plan = JSON.parse(await readFile(this.journal, 'utf8'))
    if (r.game !== this.game || !validId.test(r.id) || !validHash.test(r.manifest))
      throw Error('Check the full backup recovery record.')
    return r
  }
  private async originals() {
    const d = this.engine.deployment
    const r = await d.read()
    const names = new Set(r && r.phase !== 'restored' ? Object.keys(r.original) : [])
    for (const name of managed) if (await stat(join(d.backup, name))) names.add(name)
    return managed.filter((n) => names.has(n))
  }
  async overview() {
    const backups: BackupInfo[] = []
    const d = this.engine.deployment
    const auto = await stat(d.backup).catch(() => null)
    if (auto) {
      const files = await this.originals().catch(() => [] as (typeof managed)[number][])
      let size = 0,
        ok = validArchiveSet(files)
      for (const name of files) {
        const f = await stat(join(d.backup, name)).catch(() => null)
        if (!f?.isFile()) ok = false
        else size += f.size
      }
      backups.push({
        id: 'auto',
        files,
        size,
        date: auto.birthtime.toISOString(),
        status: ok ? this.checked.get('auto') || 'unchecked' : 'damaged',
      })
    }
    for (const id of (await readdir(this.root).catch(() => [])).filter((n) => validId.test(n))) {
      try {
        const m = await this.load(id)
        if (m.game !== this.game) continue
        backups.push({
          id,
          date: m.date,
          files: m.entries.map((e) => e.name),
          size: m.entries.reduce((s, e) => s + e.size, 0),
          status: this.checked.get(id) || 'unchecked',
        })
      } catch {
        backups.push({ id, date: '', files: [], size: 0, status: 'damaged' })
      }
    }
    const entries = this.game ? await inventory(this.game).catch(() => []) : []
    const record = await d.read()
    if (record?.phase === 'installed') {
      for (const entry of entries) {
        if (Object.hasOwn(record.original, entry.name)) {
          const file = await stat(join(d.backup, entry.name)).catch(() => null)
          if (file?.isFile()) entry.size = file.size
        }
      }
    }
    const repair = await this.interruption()
    return {
      backups: backups.sort((a, b) => b.date.localeCompare(a.date)),
      fullBytes: entries.reduce((s, e) => s + e.size, 0),
      fullCount: entries.length,
      backupFree: await free(this.root).catch(() => 0),
      repair: repair?.id,
      review: this.plan
        ? { id: this.plan.id, files: Object.keys(this.plan.before), bytes: this.plan.bytes }
        : undefined,
    }
  }
  async verify(id: string) {
    this.checked.set(id, 'damaged')
    if (id === 'auto') {
      this.progress('Verifying automatic backup')
      const files = await this.originals()
      if (!validArchiveSet(files)) throw Error('Automatic originals are missing.')
      await this.engine.deployment.verify(this.engine.deployment.backup, subset(baseline, files))
    } else {
      const dir = await this.dir(id)
      const m = await this.load(id)
      if (m.game !== this.game) throw Error('The backup belongs to a different game.')
      for (const [i, e] of m.entries.entries()) {
        this.progress('Verifying ' + (i + 1) + ' of ' + m.entries.length + ' · ' + e.name)
        if ((await hash(join(dir, e.name))) !== e.digest)
          throw Error('Backup verification failed for ' + e.name)
      }
    }
    this.checked.set(id, 'verified')
  }
  async create() {
    await idle()
    const game = this.game
    if (!game || (await realpath(game)) !== game) throw Error('Choose the game folder in Settings.')
    const exe = await hash(join(game, 'GRB.exe'))
    const entries = await inventory(game)
    if (archives.some((n) => !entries.some((e) => e.name === n)))
      throw Error('Missing required game archives.')
    const d = this.engine.deployment
    const r = await d.read()
    const applied = r && r.phase !== 'restored'
    if (applied) {
      if (r.game !== game || r.phase !== 'installed')
        throw Error('Recover the last repack before creating another backup.')
      await d.verify(game, r.modded)
      await this.verify('auto')
    }
    const id = 'GRB-full-' + randomUUID()
    const manifest: Manifest = { id, game, exe, date: new Date().toISOString(), entries: [] }
    const sources = entries.map((e) =>
      join(applied && Object.hasOwn(r.original, e.name) ? d.backup : game, e.name),
    )
    let needed = 0
    for (const src of sources) needed += (await stat(src))!.size
    if ((await free(this.root)) < needed + 1024 ** 2)
      throw Error('Not enough space for a full archive backup.')
    const dir = join(this.root, id)
    await mkdir(dir)
    const created: string[] = []
    try {
      for (const [i, src] of sources.entries()) {
        const name = entries[i].name
        this.progress('Backing up ' + (i + 1) + ' of ' + entries.length + ' · ' + name)
        const digest = await hash(src)
        const target = join(dir, name)
        created.push(target)
        await cloneChecked(src, target, digest)
        manifest.entries.push({ name, digest, size: (await stat(target))!.size })
      }
      await idle()
      if ((await hash(join(game, 'GRB.exe'))) !== exe) throw Error('Game build changed during backup.')
      await save(join(dir, 'backup.json'), manifest)
      this.checked.set(id, 'verified')
    } catch (e) {
      if ((await realpath(dir)) === dir) for (const path of created) await rm(path, { force: true })
      throw e
    }
  }

  async review(id: string) {
    this.plan = undefined
    await idle()
    const dir = await this.dir(id)
    const manifest = await hash(join(dir, 'backup.json'))
    const m = await this.load(id)
    const game = this.game
    if (
      !game ||
      (await realpath(game)) !== game ||
      m.game !== game ||
      (await hash(join(game, 'GRB.exe'))) !== m.exe
    )
      throw Error('Choose a backup from this game location and build.')
    const active = await this.engine.deployment.read()
    if (
      active &&
      active.phase !== 'restored' &&
      Object.keys(active.original).some(
        (name) => m.entries.find((e) => e.name === name)?.digest !== active.original[name],
      )
    )
      throw Error('This backup does not contain the expected originals. Restore the automatic backup first.')
    await this.verify(id)
    const before: Plan['before'] = {}
    let bytes = 0
    for (const entry of m.entries) {
      this.progress('Comparing ' + entry.name)
      const digest = await sha(join(game, entry.name))
      if (digest !== entry.digest) {
        before[entry.name] = digest
        bytes += entry.size
      }
    }
    this.plan = { id, game, manifest, before, bytes }
  }

  // Only replace the differences reviewed by the user. Each swap is atomic and
  // resumable. Unrelated or subsequently edited files are never overwritten.
  async restore(id: string) {
    const interrupted = await this.interruption()
    const p = interrupted || this.plan
    const game = this.game
    if (!p || p.id !== id || p.game !== game || (await realpath(game)) !== game)
      throw Error('Review the backup before restoring.')
    const dir = await this.dir(id)
    if ((await hash(join(dir, 'backup.json'))) !== p.manifest) throw Error('Backup changed. Review it again.')
    const m = await this.load(id)
    await idle()
    if (m.game !== game || (await hash(join(game, 'GRB.exe'))) !== m.exe)
      throw Error('Game version changed. Restore stopped.')
    if (interrupted) await this.verify(id)
    const pending = []
    for (const e of m.entries) {
      this.progress('Checking ' + e.name)
      const current = await sha(join(game, e.name))
      if (current === e.digest) continue
      if (current !== p.before[e.name]) throw Error('Game files changed after review. Restore stopped.')
      pending.push(e)
    }
    if (pending.length && (await free(game)) < Math.max(...pending.map((e) => e.size)) + 1024 ** 2)
      throw Error('Not enough space to restore the largest archive.')
    await save(this.journal, p)
    for (const e of pending) {
      this.progress('Restoring ' + e.name)
      const path = join(game, e.name)
      let temp = join(game, '.' + id + '-' + e.name + '.tmp')
      let own = false
      try {
        if (await stat(temp)) {
          const prior = await hash(temp)
          if (prior !== e.digest) {
            // Preserve an unidentified temporary file, even on recovery.
            temp = join(game, '.grb-' + randomUUID() + '.tmp')
          }
        }
        if (!(await stat(temp))) {
          own = true
          await cloneChecked(join(dir, e.name), temp, e.digest)
        }
        await idle()
        if ((await sha(path)) !== p.before[e.name])
          throw Error('File changed during restore. Check ' + e.name)
        await rename(temp, path)
        if ((await hash(path)) !== e.digest) throw Error('Could not verify ' + e.name)
      } finally {
        if (own) await rm(temp, { force: true })
      }
    }
    await this.engine.deployment.markRestored(game)
    await unlink(this.journal)
    this.plan = undefined
  }
  async remove(id: string) {
    if (id === 'auto' || (await this.interruption())) throw Error('This backup is protected.')
    const m = await this.load(id)
    const dir = await this.dir(id)
    if (m.game !== this.game) throw Error('This backup belongs to a different installation.')
    await this.verify(id)
    for (const e of m.entries) await unlink(join(dir, e.name))
    await unlink(join(dir, 'backup.json'))
    await rmdir(dir).catch(() => {})
  }
}
