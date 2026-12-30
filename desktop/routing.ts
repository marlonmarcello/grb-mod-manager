export const forge = /^DataPC(?:_[a-z0-9_]+)?(?:\.forge)?$/i

export function targetHint(source: string, choices: string[]) {
  const parts = source.split('/').reverse()
  for (const part of parts) {
    const value = part.toLowerCase().replace(/\.forge$/, '')
    const type = /teammate_template|^buildtables?$/.test(value)
      ? 'teammate_template'
      : /dbcontainer/.test(value)
        ? 'dbcontainer'
        : ''
    const aliases: Record<string, string> = {
      main: 'datapc_patch_01',
      extra: 'datapc_extra_patch_01',
      resources: 'datapc_resources_patch_01',
      resource: 'datapc_resources_patch_01',
    }
    if (!type && !forge.test(part) && !Object.hasOwn(aliases, value)) continue
    const found = choices.filter((c) =>
      type
        ? c.toLowerCase().includes(type)
        : c.toLowerCase().replace(/\.forge$/, '') === (aliases[value] ?? value),
    )
    return found.length === 1 ? found[0] : ''
  }
  return ''
}
