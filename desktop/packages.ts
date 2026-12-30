import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { crc32 } from 'node:zlib'
import { openPromise } from 'yauzl'
import type { LocalMod, Mod, Preview } from './api'
import { containerKey, safeSegment, stat, resourceKey } from './paths'
import { targetHint } from './routing'

// Never execute code or unpack an archive tree onto disk. Store only numbered payloads.
const supported =
  /\.(data|buildtable|entitybuilder|textureset|texturemap|mesh|material|skeleton|cloth|GR_[a-z0-9_]+DBEntry|DB[a-z0-9_]+)$/i
const maxBytes = 4 * 1024 ** 3
const maxFiles = 12000
type Entry = { path: string; name: string; hash: string; size: number; index: number }
export type Draft = { preview: Preview; entries: Entry[]; directory: string }

async function walk(
  root: string,
  visit: (name: string, size: number, open: () => Promise<Readable>) => Promise<void>,
) {
  let count = 0
  async function descend(dir: string, prefix: string, depth: number) {
    if (depth > 20) throw Error('Choose a smaller mod folder.')
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (++count > maxFiles) throw Error('Choose a smaller mod folder.')
      const path = join(dir, item.name)
      const info = await stat(path)
      if (info?.isDirectory()) await descend(path, prefix + item.name + '/', depth + 1)
      if (info?.isFile()) await visit(prefix + item.name, info.size, async () => createReadStream(path))
    }
  }
  await descend(root, basename(root) + '/', 0)
}

export async function inspect(home: string, source: string, choices: string[]): Promise<Draft> {
  const id = randomUUID()
  const directory = join(home, 'incoming', id)
  const info = await stat(source)
  if (!info) throw Error('The selected file no longer exists.')
  const entries: Entry[] = []
  const preview: Preview = {
    id,
    name: basename(source, info.isFile() ? extname(source) : ''),
    groups: [],
    ignored: 0,
    bytes: 0,
  }
  const groups = new Map<string, string[]>()
  async function visit(path: string, size: number, open: () => Promise<Readable>, crc?: number) {
    const parts = path.split('/')
    parts.forEach(safeSegment)
    const name = parts.pop()!
    if (!supported.test(name) || parts.includes('__MACOSX') || name.startsWith('._')) {
      preview.ignored++
      return
    }
    if (size <= 0 || preview.bytes + size > maxBytes)
      throw Error('Empty file or package exceeds the 4 GB import limit.')
    const index = entries.length
    const digest = createHash('sha256')
    const stream = await open()
    let checksum = 0,
      actual = 0
    stream.on('data', (data: Buffer) => {
      actual += data.length
      if (actual > size) stream.destroy(Error('File size mismatch.'))
      digest.update(data)
      if (crc !== undefined) checksum = crc32(data, checksum)
    })
    await pipeline(stream, createWriteStream(join(directory, String(index)), { flags: 'wx' }))
    if (size !== actual || (crc !== undefined && checksum !== crc)) throw Error('Corrupt file in package.')
    const folder = parts.join('/')
    if (!groups.has(folder)) groups.set(folder, [])
    groups.get(folder)!.push(name)
    entries.push({ path: folder, name, index, hash: digest.digest('hex'), size })
    preview.bytes += size
  }

  await mkdir(directory, { recursive: true })
  try {
    if (info.isDirectory()) await walk(source, visit)
    else if (/\.zip$/i.test(source)) {
      const archive = await openPromise(source, { lazyEntries: true })
      try {
        if (archive.entryCount > maxFiles)
          throw Error('Archive has too many entries. Import a smaller folder.')
        for await (const entry of archive.eachEntry()) {
          if (entry.fileName.endsWith('/')) continue
          if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000)
            throw Error('Archive contains a link.')
          await visit(
            entry.fileName,
            entry.uncompressedSize,
            () => archive.openReadStreamPromise(entry),
            entry.crc32,
          )
        }
      } finally {
        archive.close()
      }
    } else await visit(basename(source), info.size, async () => createReadStream(source))
    if (!entries.length)
      throw Error(
        'No supported Anvil files found. For .7z or .rar, unpack first and select the mod folder. Install tools and complete .forge archives separately.',
      )
    preview.groups = [...groups].map(([path, files]) => ({ path, files, target: targetHint(path, choices) }))
    return { preview, entries, directory }
  } catch (e) {
    await rm(directory, { force: true, recursive: true })
    throw e
  }
}

export async function installDraft(
  draft: Draft,
  name: string,
  folders: string[],
  choices: string[],
  mod?: Mod,
) {
  const { preview, entries, directory } = draft
  if (!name.trim() || name.length > 160) throw Error('Enter a name of 1 to 160 characters.')
  const routes = new Map(preview.groups.map((g, i) => [g.path, folders[i]]))
  const seen = new Set<string>()
  const local: LocalMod = { id: preview.id, name: name.trim(), enabled: false, files: [], bytes: 0, mod }
  const included = entries.filter((e) => routes.get(e.path) !== '-')
  if (!included.length) throw Error('Choose at least one group to import.')
  for (const e of included) {
    const target = routes.get(e.path)
    if (!target || !choices.includes(target))
      throw Error('Choose an existing unpacked folder for each group or skip it.')
    const key = resourceKey(target, e.name)
    if (seen.has(key))
      throw Error('Multiple versions of ' + e.name + ' target the same folder. Skip one variant.')
    seen.add(key)
    local.files.push({ target, hash: e.hash, name: e.name })
    local.bytes += e.size
  }
  for (const file of local.files) {
    if (seen.has(containerKey(file.target)))
      throw Error('Choose either a whole .data container or its nested files. Skip the other group.')
  }
  // Compact selected payloads in source order. Skipped variants stay out of the library.
  const dest = join(directory, 'payload')
  await mkdir(dest)
  for (const [index, entry] of included.entries())
    await rename(join(directory, String(entry.index)), join(dest, String(index)))
  return local
}
