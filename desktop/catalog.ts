import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readdir, realpath, unlink } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, isAbsolute, sep } from 'node:path'
import { openPromise } from 'yauzl'
import type { Archive, Profile, Mod, Inspection } from './api'
import { zipHash } from './automatic'
import { cloneChecked, hash } from './deployment'
import { stat, safeSegment } from './paths'
import type { Nexus } from './nexus'

export function contains(folder: string, target: string) {
  const rel = relative(folder, target)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export const defaults = (): Profile[] => [
  { id: 'modded', name: 'Modded', enabled: [] },
  { id: 'vanilla', name: 'Vanilla', enabled: [] },
]
export function profile(list: Profile[], id: string) {
  const entry = list.find((p) => p.id === id)
  if (!entry) throw Error('Profile no longer exists.')
  return entry
}
export function editProfile(list: Profile[], value: string, id?: string, duplicate?: string) {
  const name = value.trim()
  if (!name || name.length > 48 || /[\x00-\x1F]/.test(name))
    throw Error('Enter a profile name of 1 to 48 characters.')
  if (id === 'vanilla') throw Error('Vanilla is a protected profile.')
  if (list.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase()))
    throw Error('This profile name is already in use.')
  if (id) {
    profile(list, id).name = name
    return id
  }
  const entry = { id: randomUUID(), name, enabled: duplicate ? [...profile(list, duplicate).enabled] : [] }
  list.push(entry)
  return entry.id
}

export function pending(enabled: string[], applied: string[]) {
  return enabled.length !== applied.length || enabled.some((id) => !applied.includes(id))
}

export const formats = /\.(zip|rar|7z)$/i
async function validate(path: string) {
  if (!formats.test(path)) throw Error('Select a ZIP, RAR or 7z archive.')
  if (/\.zip$/i.test(path)) {
    const zip = await openPromise(path, { lazyEntries: true, autoClose: false }).catch(() => {
      throw Error('This ZIP is incomplete or invalid.')
    })
    zip.close()
  } else {
    const file = await open(path, 'r')
    try {
      const data = Buffer.alloc(6)
      await file.read(data, 0, 6, 0)
      if (data.toString('hex') !== (/\.rar$/i.test(path) ? '526172211a07' : '377abcaf271c'))
        throw Error('Invalid archive header.')
    } finally {
      await file.close()
    }
  }
}
export interface Fingerprint {
  size: number
  modified: number
  changed?: number
  id: string
  md5: string
}
export type Lookup = { mod: Mod; version: string; updateVersion?: string }
export interface Catalog {
  files: Record<string, Fingerprint>
  matches: Record<string, Lookup>
  labels: Record<string, string>
}
export const emptyCatalog = (): Catalog => ({ files: {}, matches: {}, labels: {} })
async function identify(path: string, previous?: Fingerprint, stage?: (message: string) => void) {
  const meta = await stat(path)
  if (!meta?.isFile() || meta.nlink !== 1) throw Error('Select an ordinary archive file.')
  if (
    previous?.size === meta.size &&
    previous.modified === meta.mtimeMs &&
    (previous.changed === undefined || previous.changed === meta.ctimeMs)
  )
    return { ...previous, changed: meta.ctimeMs }
  stage?.('Checking ' + basename(path))
  const signature = createHash('sha256')
  const lookup = createHash('md5')
  for await (const bytes of createReadStream(path)) {
    signature.update(bytes)
    lookup.update(bytes)
  }
  const end = await stat(path)
  if (!end || end.size !== meta.size || end.mtimeMs !== meta.mtimeMs || end.ctimeMs !== meta.ctimeMs)
    throw Error('File changed during import. Retry once the download finishes.')
  return {
    size: meta.size,
    modified: meta.mtimeMs,
    changed: meta.ctimeMs,
    id: signature.digest('hex').toUpperCase(),
    md5: lookup.digest('hex'),
  }
}

type Inspect = (path: string, id: string) => Promise<Inspection | undefined>

export async function scan(
  folder: string,
  catalog: Catalog,
  refs: string[],
  nexus?: Nexus,
  stage?: (msg: string) => void,
  inspect?: Inspect,
) {
  const files: Catalog['files'] = {}
  const warnings: string[] = []
  const entries = await readdir(folder, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile() || !formats.test(entry.name)) continue
    const path = join(folder, entry.name)
    try {
      files[entry.name] = await identify(path, catalog.files[entry.name], stage)
    } catch {
      warnings.push('Skipped ' + entry.name + '. Check the file and refresh.')
    }
  }
  catalog.files = files
  const result = await listArchives(folder, catalog, refs, { nexus, inspect, stage })
  return { items: result.items, warning: [...warnings, result.warning].filter(Boolean).join(' ') }
}

// Imports already know which files were verified. Reuse the existing rows, including
// unmatched and unsupported archives, without opening them or asking Nexus again.
export async function listArchives(
  folder: string,
  catalog: Catalog,
  refs: string[],
  {
    nexus,
    inspect,
    stage,
    previous = [],
  }: {
    nexus?: Nexus
    inspect?: Inspect
    stage?: (message: string) => void
    previous?: Archive[]
  },
) {
  const existing = new Map(previous.filter((a) => !a.missing).map((a) => [a.id, a]))
  const items = new Map<string, Archive>()
  let offline = false
  for (const filename of Object.keys(catalog.files).sort((a, b) => a.localeCompare(b))) {
    const sig = catalog.files[filename]
    const { id, size } = sig
    if (id === zipHash.toolkit) continue
    const duplicate = items.get(id)
    if (duplicate) {
      duplicate.duplicates = (duplicate.duplicates || 0) + 1
      continue
    }
    const prior = existing.get(id)
    if (prior?.filename === filename) {
      items.set(id, { ...prior, duplicates: undefined })
      continue
    }
    if (!prior && nexus?.hasKey && !offline) {
      stage?.('Checking Nexus for ' + filename)
      try {
        const match = await nexus.identify(sig.md5)
        if (match) catalog.matches[id] = match
      } catch {
        offline = true
      }
    }
    const match = catalog.matches[id]
    const ue = id === zipHash.mod
    const inspection =
      !ue && /\.zip$/i.test(filename) ? await inspect?.(join(folder, filename), id) : undefined
    const gear = inspection && 'tables' in inspection ? inspection : undefined
    const variations = inspection && 'variations' in inspection ? inspection.variations : undefined
    const problem =
      inspection && 'problem' in inspection
        ? inspection.problem
        : !/\.zip$/i.test(filename)
          ? 'Repacking supports ZIP archives. Extract this archive and put the mod files in a ZIP to check compatibility.'
          : undefined
    const name = match?.mod.name || (ue ? 'Unlock Everything 3.0' : basename(filename, extname(filename)))
    catalog.labels[id] = name
    items.set(id, {
      id,
      name,
      filename,
      size,
      version: match?.version || (ue ? '3.0' : ''),
      supported: ue || !!gear,
      gear,
      variations,
      problem,
      mod: match?.mod,
      updateVersion: match?.updateVersion,
    })
  }
  for (const id of refs)
    if (!items.has(id))
      items.set(id, {
        id,
        name: catalog.labels[id] || 'Missing archive',
        filename: '',
        version: '',
        size: 0,
        supported: false,
        missing: true,
      })
  return {
    items: [...items.values()],
    warning: offline ? 'Nexus lookup unavailable. Local archives are still available.' : '',
  }
}

// Verify the independent copy and recheck the source before completing a move.
// Never replace a same-name file or remove a duplicate from its original location.
export async function importArchive(
  source: string,
  folder: string,
  blocked: string[],
  files: Catalog['files'],
  keepCopy: boolean,
) {
  if (!(await stat(source))?.isFile()) throw Error('Select an archive.')
  const path = await realpath(source)
  const filename = safeSegment(basename(path))
  if (blocked.some((root) => root && contains(root, path)))
    throw Error('Cannot import an archive from the game, backup or internal tools folder.')
  await validate(path)
  const inLibrary = dirname(path) === folder
  const signature = await identify(path, inLibrary ? files[filename] : undefined)
  const { id } = signature
  if (id === zipHash.toolkit) throw Error('Choose the AnvilToolkit ZIP under Settings.')
  if (inLibrary) {
    files[filename] = signature
    return 'Archive already in the library.'
  }
  // Only stat potential duplicates. A user can remove or replace one outside
  // the manager and then re-import the original without a manual Refresh.
  for (const [name, prior] of Object.entries(files)) {
    if (prior.id !== id) continue
    const existing = join(folder, safeSegment(name))
    if (!(await stat(existing))) {
      delete files[name]
      continue
    }
    files[name] = await identify(existing, prior)
    if (files[name].id === id) return 'Already in the library. The source was kept.'
  }
  const dest = join(folder, filename)
  if (await stat(dest))
    throw Error('A different file already uses this name. Rename the incoming file first.')
  await cloneChecked(path, dest, id)
  const stored = await stat(dest)
  if (!stored?.isFile() || stored.nlink !== 1 || stored.size !== signature.size)
    throw Error('The library copy changed during import. Refresh the library.')
  files[filename] = { ...signature, modified: stored.mtimeMs, changed: stored.ctimeMs }
  if (!keepCopy) {
    if ((await hash(path)) !== id) throw Error('Source changed. Both files have been kept.')
    await unlink(path)
  }
  return ''
}
