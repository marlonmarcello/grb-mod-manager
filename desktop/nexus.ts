import type { Mod, Page, Search } from './api'

const domain = 'ghostreconbreakpoint'
const game = '/v1/games/' + domain
const query = `query Breakpoint($where:ModsFilter!, $order:[ModsSort!]!, $offset:Int!) {
  mods(filter:$where, sort:$order, offset:$offset, count:24) {
    totalCount
    nodes {
      modId name author summary downloads endorsements version updatedAt
      thumbnailLargeUrl pictureUrl modCategory { name }
    }
  }
}`

export function checkId(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw Error('Invalid Nexus mod ID.')
  return value
}

export function variables({ text, category, sort, page }: Search) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 500) throw Error('Invalid page.')
  const term = text.trim().slice(0, 180)
  const id = term.match(
    /^(?:#|https?:\/\/(?:www\.)?nexusmods\.com\/ghostreconbreakpoint\/mods\/)?(\d+)(?:[/?#].*)?$/i,
  )
  const filter = (value: string | boolean, op = 'EQUALS') => ({ value, op })
  const where = {
    gameId: filter('3030'),
    adultContent: filter(false),
    ...(category && { categoryName: filter(category) }),
    ...(id ? { modId: filter(id[1]) } : term && { name: filter(term, 'WILDCARD') }),
    ...(sort === 'popular' &&
      !term && {
        createdAt: filter(String(Math.floor(Date.now() / 1000) - 30 * 86400), 'GTE'),
      }),
  }
  const field = ['createdAt', 'updatedAt', 'endorsements'].includes(sort) ? sort : 'downloads'
  return { where, order: [{ [field]: { direction: 'DESC' } }], offset: page * 24 }
}

export class Nexus {
  private readonly seen = new Map<number, Mod>()
  private readonly pages = new Map<string, { date: number; page: Page }>()

  constructor(private readonly key: string) {}
  get hasKey() {
    return Boolean(this.key)
  }

  lookup(id: number) {
    const mod = this.seen.get(checkId(id))
    if (!mod) throw Error('Refresh Discover and try again.')
    return mod
  }

  private async request<T>(path: string, data?: object): Promise<T> {
    if (!this.key) throw Error('Connect Nexus Mods in Settings first.')
    const result = await fetch('https://api.nexusmods.com' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        apikey: this.key,
        'Content-Type': 'application/json',
        'Application-Name': 'GRB Mod Manager',
        'Application-Version': '0.1.0',
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(18000),
    }).catch(() => {
      throw Error('Could not reach Nexus Mods. Check your connection and retry.')
    })
    if (result.status === 401 || result.status === 403)
      throw Error('Nexus denied access. Check your API key and account permissions.')
    if (result.status === 429) throw Error('Nexus rate limit reached. Try again later.')
    if (!result.ok) throw Error('Nexus Mods returned HTTP ' + result.status + '. Please try again.')
    return result.json() as Promise<T>
  }

  async validate() {
    const info = await this.request<{ is_premium: boolean }>('/v1/users/validate.json')
    if (typeof info.is_premium !== 'boolean') throw Error('Unexpected Nexus account response.')
    return info.is_premium
  }

  async identify(md5: string) {
    if (!/^[a-f0-9]{32}$/.test(md5)) throw Error('Invalid archive checksum.')
    const rows = await this.request<
      Array<{ mod: { mod_id: number }; file_details: { version: string; file_id: number } }>
    >(game + '/mods/md5_search/' + md5 + '.json').catch((e) => {
      if (String(e).includes('HTTP 404')) return []
      throw e
    })
    if (!rows?.length || new Set(rows.map((x) => x.mod.mod_id)).size !== 1) return
    const id = checkId(rows[0].mod.mod_id)
    const mod = (await this.search({ text: '#' + id, category: '', sort: 'downloads', page: 0 })).nodes.find(
      (m) => m.modId === id,
    )
    if (!mod) return
    const version = rows[0].file_details.version || ''
    // Nexus page versions can be unrelated to an individual file's release.
    // Only advertise a successor if Nexus explicitly links the file IDs.
    const listing = await this.request<{
      files: { file_id: number; version: string; category_name: string }[]
      file_updates: { old_file_id: number; new_file_id: number }[]
    }>(game + '/mods/' + id + '/files.json').catch(() => undefined)
    if (!listing) return { mod, version }
    let next = rows[0].file_details.file_id
    const seen = new Set<number>()
    while (!seen.has(next)) {
      seen.add(next)
      const links = listing.file_updates?.filter((link) => link.old_file_id === next)
      if (links?.length !== 1) break
      next = links[0].new_file_id
    }
    const successor = listing.files.find(
      (f) => f.file_id === next && ['MAIN', 'OPTIONAL', 'MISCELLANEOUS'].includes(f.category_name),
    )
    return {
      mod,
      version,
      updateVersion: next !== rows[0].file_details.file_id ? successor?.version : undefined,
    }
  }

  async search(search: Search) {
    const cacheKey = JSON.stringify(search)
    const cached = this.pages.get(cacheKey)
    if (cached && Date.now() - cached.date < 300000) return cached.page
    const response = await this.request<{ data?: { mods: Page } }>('/v2/graphql', {
      query,
      variables: variables(search),
    })
    const page = response.data?.mods
    if (!page?.nodes) throw Error('Nexus could not complete this search. Try a different name or ID.')
    page.nodes.forEach((mod) => this.seen.set(mod.modId, mod))
    if (this.pages.size >= 60) this.pages.delete(this.pages.keys().next().value!)
    this.pages.set(cacheKey, { date: Date.now(), page })
    return page
  }

  async categories() {
    const { categories } = await this.request<{ categories: { name: string; category_id: number }[] }>(
      game + '.json',
    )
    return categories
      .filter((c) => c.category_id !== 1)
      .map((c) => c.name)
      .sort()
  }

  async description(id: number) {
    const mod = await this.request<{ description: string }>(game + '/mods/' + checkId(id) + '.json')
    // Render authors' instructions as plain text. No remote markup or embeds.
    return (mod.description || '')
      .replace(/<br\s*\/?>\s*\r?\n?/gi, '\n')
      .replace(/\[\*\]/g, '• ')
      .replace(/\[\/\*\]/g, '')
      .replace(/<[^>]+>|\[\/?[a-z][^\]\n]*\]/gi, '')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&nbsp;|\ufeff/g, ' ')
      .replace(/\n\s*\n\s*\n/g, '\n\n')
      .trim()
      .slice(0, 30000)
  }
}
