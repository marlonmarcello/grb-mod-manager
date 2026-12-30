import { constants, createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { Library, LocalMod, Mod, State } from './api'
import { inspect, installDraft, type Draft } from './packages'
import { containerKey, repackOrder, resourceKey, safeSegment, stat, targets, workspace } from './paths'

async function hashFile(path: string) {
  const info = await stat(path)
  if (!info) return undefined
  if (!info.isFile() || info.nlink !== 1) throw Error('Expected an ordinary file at ' + path)
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

async function writeJson(path: string, value: object) {
  const temp = path + '.new'
  await writeFile(temp, JSON.stringify(value, null, 2), { flush: true })
  await rename(temp, path)
}

async function verifiedCopy(from: string, to: string, hash: string) {
  const temp = to + '.' + randomUUID() + '.tmp'
  try {
    await copyFile(from, temp, constants.COPYFILE_EXCL)
    if ((await hashFile(temp)) !== hash) throw Error('File changed during copy. No replacement made.')
    await rename(temp, to)
  } finally {
    await rm(temp, { force: true })
  }
}

export class Manager {
  private db: Library = { root: '', toolkit: '', mods: [], saved: [], pending: [] }
  private draft?: Draft
  private readonly dbFile: string
  private readonly journal: string
  constructor(readonly home: string) {
    this.dbFile = join(home, 'library.json')
    this.journal = join(home, 'operation.json')
  }

  async init() {
    await mkdir(join(this.home, 'packages'), { recursive: true })
    if (await stat(this.dbFile)) this.db = JSON.parse(await readFile(this.dbFile, 'utf8'))
    await this.recover()
    await rm(join(this.home, 'incoming'), { recursive: true, force: true })
  }

  async state(hasKey = false): Promise<State> {
    return { ...structuredClone(this.db), targets: await targets(this.db.root), hasKey, location: this.home }
  }

  private async save(changes: Partial<Library>) {
    const next = { ...this.db, ...changes }
    await writeJson(this.dbFile, next)
    this.db = next
  }

  async configure(what: 'root' | 'toolkit', path: string) {
    if (what === 'root') {
      const root = await workspace(path)
      if (root !== this.db.root && (this.db.mods.some((m) => m.enabled) || this.db.pending.length))
        throw Error('Disable your mods and finish the repack queue before switching workspaces.')
      await this.save({ root })
    } else {
      if (!/[\\/]AnvilToolkit\.exe$/i.test(path) || !(await stat(path))?.isFile())
        throw Error('Select AnvilToolkit.exe from your trusted AnvilToolkit installation.')
      await this.save({ toolkit: path })
    }
  }

  async bookmark(id: number, lookup: (id: number) => Mod) {
    const others = this.db.saved.filter((m) => m.modId !== id)
    const local = this.db.mods.find((m) => m.mod?.modId === id)?.mod
    await this.save({
      saved: others.length === this.db.saved.length ? [local ?? lookup(id), ...others] : others,
    })
  }

  async preview(source: string) {
    if (this.draft) await this.discard(this.draft.preview.id)
    this.draft = await inspect(this.home, source, await targets(this.db.root))
    return this.draft.preview
  }

  async discard(id: string) {
    if (this.draft?.preview.id === id) {
      await rm(this.draft.directory, { recursive: true, force: true })
      this.draft = undefined
    }
  }

  private package(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid package.')
    return join(this.home, 'packages', id)
  }

  async add(id: string, name: string, folders: string[], mod?: Mod) {
    if (!this.draft || this.draft.preview.id !== id) throw Error('Select your package again.')
    const local = await installDraft(this.draft, name, folders, await targets(this.db.root), mod)
    await rename(join(this.draft.directory, 'payload'), this.package(id))
    await this.save({ mods: [local, ...this.db.mods] })
    await this.discard(id)
  }

  private find(id: string) {
    const mod = this.db.mods.find((m) => m.id === id)
    if (!mod) throw Error('Mod no longer exists.')
    return mod
  }

  async remove(id: string) {
    if (this.find(id).enabled) throw Error('Disable this mod before removing it.')
    await this.save({ mods: this.db.mods.filter((m) => m.id !== id) })
    await rm(this.package(id), { recursive: true, force: true })
  }

  async done(target: string) {
    if (target !== this.db.pending[0]) throw Error('Repack the inner containers first.')
    await this.save({ pending: this.db.pending.slice(1) })
  }

  private async checkTargets(mod: LocalMod) {
    const found = new Set(await targets(this.db.root))
    for (const file of mod.files) {
      safeSegment(file.name)
      if (!found.has(file.target))
        throw Error('Missing unpacked folder: ' + file.target + '. Check Settings.')
    }
  }

  async plan(id: string) {
    const mod = this.find(id)
    await this.checkTargets(mod)
    const occupied = new Map<string, string>()
    const containers = new Map<string, string>()
    for (const other of this.db.mods) {
      if (other.id === id || !other.enabled) continue
      for (const f of other.files) {
        occupied.set(resourceKey(f.target, f.name), other.name)
        containers.set(containerKey(f.target), other.name)
      }
    }
    const replaced: string[] = []
    for (const f of mod.files) {
      const key = resourceKey(f.target, f.name)
      const owner = occupied.get(key) || containers.get(key) || occupied.get(containerKey(f.target))
      if (owner) throw Error(f.name + ' conflicts with ' + owner + '. Disable that mod first.')
      if (!mod.enabled && this.db.pending.some((folder) => containerKey(folder) === key))
        throw Error('Repack the pending edits inside ' + f.name + ' before replacing this container.')
      const path = join(this.db.root, f.target, f.name)
      if (mod.enabled ? f.original : await stat(path)) replaced.push(f.target + '/' + f.name)
    }
    return replaced
  }

  // A journal precedes the first workspace mutation. The library is the commit point.
  // Recovery only touches files still matching a known version.
  private async apply(mod: LocalMod, enable: boolean) {
    await this.checkTargets(mod)
    for (const [i, f] of mod.files.entries()) {
      const path = join(this.db.root, f.target, f.name)
      const current = await hashFile(path)
      const wanted = enable ? f.hash : f.original
      if (current === wanted) continue
      if (current !== (enable ? f.original : f.hash))
        throw Error('Outside changes detected in ' + path + '. Restore the expected file before retrying.')
      if (wanted)
        await verifiedCopy(join(this.package(mod.id), enable ? String(i) : i + '.original'), path, wanted)
      else await unlink(path)
    }
  }

  async recover() {
    if (!(await stat(this.journal))) return
    const before: LocalMod = JSON.parse(await readFile(this.journal, 'utf8'))
    if (this.find(before.id).enabled === before.enabled) await this.apply(before, before.enabled)
    await unlink(this.journal)
  }

  async toggle(id: string, approved: string[]) {
    await this.recover()
    const mod = structuredClone(this.find(id))
    const replaced = await this.plan(id)
    if (JSON.stringify(replaced) !== JSON.stringify(approved))
      throw Error('Workspace changed since preview. Review the changes again.')
    const existing = new Set(replaced)
    for (const [i, f] of mod.files.entries()) {
      const path = join(this.db.root, f.target, f.name)
      const copy = join(this.package(id), String(i))
      const current = await hashFile(path)
      if (mod.enabled) {
        if (current !== f.hash)
          throw Error(
            'File changed outside the manager: ' + f.name + '. Disable cancelled to protect your changes.',
          )
        if (f.original && (await hashFile(copy + '.original')) !== f.original)
          throw Error('Missing or damaged backup for ' + f.name)
      } else {
        if (existing.has(f.target + '/' + f.name) !== Boolean(current))
          throw Error('File list changed. Preview again.')
        if ((await hashFile(copy)) !== f.hash) throw Error('Damaged mod file. Re-import ' + f.name)
        f.original = current
        if (current) await verifiedCopy(path, copy + '.original', current)
      }
    }
    await writeJson(this.journal, mod)
    try {
      await this.apply(mod, !mod.enabled)
      await this.save({
        mods: this.db.mods.map((m) => (m.id === id ? { ...mod, enabled: !mod.enabled } : m)),
        pending: repackOrder([...this.db.pending, ...mod.files.map((f) => f.target)]),
      })
    } finally {
      await this.recover()
    }
  }
}
