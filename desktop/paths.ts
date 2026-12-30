import { lstat, readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { forge } from './routing'

export async function stat(path: string) {
  try {
    const result = await lstat(path)
    if (result.isSymbolicLink())
      throw Error('Links and junctions are unsupported. Choose the original folder.')
    return result
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export function safeSegment(name: string) {
  if (
    !name ||
    /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  )
    throw Error('Unsafe file or folder name in this package.')
  return name
}

const nested = /^(?:\d+_-_)?(?:TEAMMATE_Template|DBContainer(?:Entry)?(?:_0x[\da-f]+)?)(?:\.data)?$/i

async function directories(path: string) {
  const list = await readdir(path, { withFileTypes: true })
  return list.filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name)
}

export async function targets(root: string) {
  if (!root || !(await stat(root))?.isDirectory()) return []
  const list: string[] = []
  for (const dir of await directories(root)) {
    if (!forge.test(dir)) continue
    list.push(dir)
    if (!/^DataPC(?:_patch_\d+)?(?:\.forge)?$/i.test(dir)) continue
    for (const prefix of [dir, dir + '/Extracted']) {
      const path = join(root, prefix)
      if (!(await stat(path))?.isDirectory()) continue
      for (const entry of await directories(path)) if (nested.test(entry)) list.push(prefix + '/' + entry)
    }
  }
  return list.sort()
}

export async function workspace(input: string) {
  const chosen = await realpath(input)
  const root = (await stat(join(chosen, 'Extracted')))?.isDirectory() ? join(chosen, 'Extracted') : chosen
  if (!(await targets(root)).length)
    throw Error(
      'No unpacked DataPC folders found. Unpack a forge in AnvilToolkit and select the Extracted folder containing it.',
    )
  return root
}

export function repackOrder(folders: string[]) {
  const all = new Set<string>()
  for (const folder of folders) {
    all.add(folder)
    all.add(folder.split('/')[0])
  }
  return [...all].sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b))
}

export function resourceKey(target: string, name: string) {
  return (target + '/' + name.replace(/^\d+_-_/, '')).toLowerCase()
}

// ATK regenerates a parent .data when repacking nested records. Mixing direct
// replacement of that container with edits inside it would discard one change.
export function containerKey(target: string) {
  const parts = target.split('/')
  if (parts.length < 2) return ''
  return resourceKey(parts[0], parts.at(-1)!.replace(/\.data$/i, '') + '.data')
}
