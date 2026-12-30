import type { Archive } from './api'
import { archives, managed, resources } from './deployment'

export const ueDigest = '9C48A3C70F8EED4C696FF7849915FEE0A9DB7BD5A6DF8A2A563D295AA50CC229'

export function planRepack(library: Archive[], enabled: string[], activeFiles: string[]) {
  const selected = enabled.map((id) => library.find((m) => m.id === id)).filter((m): m is Archive => !!m)
  const ue = enabled.includes(ueDigest)
  const gear = selected.filter((m) => m.gear)
  const patch = ue || gear.some(({ gear }) => gear!.tables || gear!.mainAssets || gear!.animationRecords)
  const resourcePatch = gear.some((m) => m.gear!.assets > 0)
  const next = managed.filter((name) =>
    name === archives[0] ? ue : name === resources ? resourcePatch : patch,
  )
  const affected = managed.filter((n) => next.includes(n) || activeFiles.includes(n))
  let problem: string | undefined
  if (
    selected.length !== enabled.length ||
    selected.some((m) => m.missing || !m.supported || (!m.gear && m.id !== ueDigest))
  )
    problem =
      'Missing or unsupported mod. Refresh the library or disable the unavailable mod in this profile.'
  const owners = new Map<string, { mod: Archive; nested: boolean }>()
  let bytes = 0,
    tables = 0,
    addedTables = 0,
    mainAssets = 0,
    animationRecords = 0,
    assets = 0
  for (const mod of gear) {
    const info = mod.gear!
    bytes += info.bytes
    tables += info.tables
    addedTables += info.addedTables
    mainAssets += info.mainAssets ?? 0
    animationRecords += info.animationRecords ?? 0
    assets += info.assets
    const claim = (key: string, name: string, nested = false) => {
      const prior = owners.get(key)
      // Shared subrecords are compared byte-for-byte in the bridge. A collision
      // involving a whole container or a BuildTable always blocks the plan.
      if (prior?.nested && nested) return
      if (prior && !problem) {
        const owner = prior.mod
        const sameName = owner.name === mod.name
        problem =
          '“' +
          (sameName ? owner.filename : owner.name) +
          '” and “' +
          (sameName ? mod.filename : mod.name) +
          '” both change ' +
          name +
          '. Disable one of these mods before repacking.'
      }
      owners.set(key, { mod, nested })
    }
    const nested = new Set(info.nested)
    for (const [id, name] of Object.entries(info.targets)) claim('id/' + id, name, nested.has(id))
    for (const name of info.names) claim(name.toLowerCase(), name.slice(name.indexOf('/') + 1))
  }
  const gib = Math.ceil(bytes / 1024 ** 3)
  if (bytes > 4 * 1024 ** 3 && !problem)
    problem = 'The selected resource files exceed 4 GiB unpacked. Disable one or more mods before repacking.'
  const space = {
    work: (ue ? 12 : patch ? 6 : 0) + (gear.length ? 1 + 2 * gib : 0),
    game: (affected.length === 1 ? 1 : 3) + gib,
    backup: Math.max(1, affected.length),
  }
  return {
    selected,
    ue,
    patch,
    next,
    affected,
    problem,
    tables,
    addedTables,
    assets,
    mainAssets,
    animationRecords,
    space,
  }
}
export type RepackPlan = ReturnType<typeof planRepack>
