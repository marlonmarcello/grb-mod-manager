import { mkdir, readFile, realpath } from 'node:fs/promises'
import { join, basename, dirname, resolve } from 'node:path'
import { Automatic, baseline, detect, gamePath, idle, zipHash } from './automatic'
import { Backups } from './backups'
import { planRepack } from './plan'
import { hash, save, archives, subset } from './deployment'
import type { Action, Archive, Dashboard, Folder, InstallProgress, Mod, Paths, Profile } from './api'
import {
  contains,
  defaults,
  editProfile,
  emptyCatalog,
  formats,
  importArchive,
  listArchives,
  pending,
  profile,
  scan,
  type Catalog,
} from './catalog'
import { stat, safeSegment } from './paths'
import type { Account } from './account'

interface Database {
  paths: Paths
  profiles: Profile[]
  current: string
  catalog: Catalog
  saved: Mod[]
}
export interface Host {
  account: Account
  choose: (input: Folder | 'toolkit' | 'import' | 'key') => Promise<string[]>
  launch: (file: string) => Promise<void>
  trash: (file: string) => Promise<void>
  progress: (p: InstallProgress) => void
}
export class Session {
  private db!: Database
  private defaults!: Paths
  private engine!: Automatic
  private backups!: Backups
  private files: Archive[] = []
  private phase: Dashboard['phase'] = 'clean'
  private warning = ''
  private libraryAvailable = false
  private get dbPath() {
    return join(this.home, 'manager.json')
  }
  private get auto() {
    return join(this.home, 'Automatic')
  }
  private get active() {
    return profile(this.db.profiles, this.db.current)
  }
  private applied: string[] = []
  private activeFiles: string[] = []
  private get originals() {
    return join(this.db.paths.backups, 'GRB-Originals')
  }
  private step = (label: string) => this.host.progress({ step: 0, label })
  constructor(
    private home: string,
    private bridge: string,
    private host: Host,
  ) {}
  private configure() {
    this.engine = new Automatic(
      this.auto,
      this.bridge,
      this.host.progress,
      this.db.paths.game,
      this.originals,
    )
    this.backups = new Backups(this.engine, this.db.paths.backups, this.step)
  }
  private async persist(next: Database) {
    await save(this.dbPath, next)
    this.db = next
  }
  private async validateFolders(paths: Paths) {
    const { game, mods, backups } = paths
    const list = [game, mods, backups, this.auto, join(this.home, 'Library')].filter(Boolean)
    for (const a of list) {
      if (!a || resolve(a) !== a || dirname(a) === a)
        throw Error('Choose a dedicated folder rather than a drive root.')
      if ((await stat(a)) && (await realpath(a)) !== a)
        throw Error('Folder moved or redirected. Check Settings.')
      if (list.some((b) => b !== a && contains(a, b)) || list.filter((b) => a === b).length > 1)
        throw Error('Choose separate folders for the game, library, backups and manager data.')
    }
  }
  async init() {
    await mkdir(this.auto, { recursive: true })
    this.defaults = {
      game: await detect(),
      mods: join(this.home, 'Mods'),
      backups: join(this.home, 'Backups'),
    }
    if (await stat(this.dbPath)) this.db = JSON.parse(await readFile(this.dbPath, 'utf8'))
    else {
      const legacy = join(this.home, 'Library', 'library.json')
      const previous = (await stat(legacy)) ? JSON.parse(await readFile(legacy, 'utf8')) : {}
      if (previous.pending?.length || previous.mods?.some((m: { enabled: boolean }) => m.enabled))
        throw Error(
          'Disable any legacy manual mods and finish their repack queue in the earlier manager first.',
        )
      this.db = {
        paths: { ...this.defaults },
        profiles: defaults(),
        current: 'modded',
        catalog: emptyCatalog(),
        saved: previous.saved || [],
      }
      this.configure()
      const old = await this.engine.deployment.read()
      if (old && old.phase !== 'restored') {
        this.db.paths.game = old.game
        this.db.profiles[0].enabled = [zipHash.mod]
        const legacyOriginals = join(this.auto, 'Originals')
        const expected = subset(baseline, archives)
        await this.engine.deployment.verify(legacyOriginals, expected)
        await this.engine.deployment.backupOriginals(legacyOriginals, expected)
      }
      await this.validateFolders(this.db.paths)
      for (const dir of [this.db.paths.mods, this.db.paths.backups]) await mkdir(dir, { recursive: true })
      await this.persist(this.db)
    }
    this.configure()
    await this.check()
    await this.refresh(false)
  }
  private async check() {
    const r = await this.engine.deployment.read()
    this.phase = 'clean'
    this.applied = []
    this.activeFiles = []
    if (r && r.phase !== 'restored') {
      if (r.game !== this.db.paths.game)
        throw Error('The recorded repack belongs to a different game directory.')
      this.activeFiles = Object.keys(r.original)
      this.applied = r.mods ?? [zipHash.mod]
      if (r.phase !== 'installed') this.phase = 'recovery'
      else {
        try {
          await this.engine.deployment.verify(r.game, r.modded)
          this.phase = 'installed'
        } catch {
          this.phase = 'changed'
        }
      }
    }
  }

  private get referencedIds() {
    return [...new Set([...this.db.profiles.flatMap((p) => p.enabled), ...this.applied])]
  }
  private async refresh(lookup: boolean) {
    const { paths, catalog } = this.db
    const refs = this.referencedIds
    this.libraryAvailable = false
    this.files = refs.map((id) => ({
      id,
      name: catalog.labels[id] || 'Missing archive',
      filename: '',
      missing: true,
      size: 0,
      version: '',
      supported: false,
    }))
    try {
      await this.validateFolders(paths)
      await this.engine.checkSources()
      const result = await scan(
        paths.mods,
        catalog,
        refs,
        lookup ? this.host.account.client : undefined,
        this.step,
        (path, id) => this.engine.inspect(path, id),
      )
      this.files = result.items
      this.warning = result.warning
      this.libraryAvailable = true
      await this.persist(this.db)
    } catch (e) {
      this.warning =
        'Library unavailable. Check your paths in Settings. ' + (e instanceof Error ? e.message : '')
      if (lookup) throw e
    }
  }
  async archivePath(id: string) {
    const file = this.files.find((item) => item.id === id)
    if (!this.libraryAvailable || !file || file.missing || !formats.test(file.filename))
      throw Error('Archive unavailable. Refresh the library.')
    const root = this.db.paths.mods
    const path = join(root, safeSegment(file.filename))
    const fingerprint = this.db.catalog.files[file.filename]
    const info = await stat(path)
    if (
      !info?.isFile() ||
      info.nlink !== 1 ||
      fingerprint?.id !== id ||
      fingerprint.size !== info.size ||
      fingerprint.modified !== info.mtimeMs ||
      fingerprint.changed !== info.ctimeMs ||
      (await realpath(path)).toLowerCase() !== path.toLowerCase()
    )
      throw Error('Archive moved or changed. Refresh the library.')
    return path
  }
  async state(): Promise<Dashboard> {
    const { account } = this.host
    const { paths, current, saved, profiles } = this.db
    const toolkit = await this.engine.configured()
    const plan = planRepack(this.files, this.active.enabled, this.activeFiles)
    return {
      paths,
      defaults: this.defaults,
      current,
      saved,
      profiles,
      archives: this.files,
      applied: this.applied,
      repackFiles: plan.affected,
      repackProblem: plan.problem,
      space: plan.space,
      activeFiles: this.activeFiles,
      phase: this.phase,
      toolkit,
      libraryAvailable: this.libraryAvailable,
      hasKey: account.client.hasKey,
      premium: account.premium,
      keyError: account.error,
      ...(await this.backups.overview()),
      warning: this.warning,
    }
  }
  private async changePath(field: Folder, reset?: boolean) {
    if (!['game', 'mods', 'backups'].includes(field)) throw Error('Invalid setting.')
    if (field !== 'mods' && this.phase !== 'clean')
      throw Error('Restore the automatic backup before changing the game or backup location.')
    const chosen = reset ? this.defaults[field] : (await this.host.choose(field))[0]
    if (!chosen) return
    if (reset && field !== 'game') await mkdir(chosen, { recursive: true })
    const value = field === 'game' ? await gamePath(chosen) : await realpath(chosen)
    const paths = { ...this.db.paths, [field]: value }
    await this.validateFolders(paths)
    if (!(await stat(value))?.isDirectory()) throw Error('Select an existing directory.')
    await this.persist({ ...this.db, paths, catalog: { ...this.db.catalog, files: {} } })
    this.configure()
    await this.refresh(false)
  }
  private async import(keepCopy: boolean, dropped?: string[]) {
    const paths = this.db.paths
    if (typeof keepCopy !== 'boolean') throw Error('Choose whether to keep the original files.')
    if (!(await this.engine.configured()))
      throw Error('Set up AnvilToolkit in Settings before importing mods.')
    if (!this.libraryAvailable) throw Error('Select an available library directory first.')
    const choices = dropped ?? (await this.host.choose('import'))
    if (!choices.length) return
    for (const path of choices) {
      if (!/\.(zip|rar|7z)$/i.test(path) || !(await stat(path))?.isFile())
        throw Error('Select only ZIP, RAR or 7z archive files.')
    }
    await this.validateFolders(paths)
    await this.engine.checkSources()
    const { catalog } = this.db
    const notes: string[] = []
    try {
      for (const source of choices) {
        this.step('Importing ' + basename(source))
        const message = await importArchive(
          source,
          paths.mods,
          [paths.game, paths.backups, this.auto, join(this.home, 'Library')],
          catalog.files,
          keepCopy,
        )
        if (message) notes.push(message)
      }
    } finally {
      // Publish every verified copy even if a later file in the batch fails.
      const result = await listArchives(paths.mods, catalog, this.referencedIds, {
        nexus: this.host.account.client,
        inspect: (path, id) => this.engine.inspect(path, id),
        stage: this.step,
        previous: this.files,
      })
      this.files = result.items
      this.warning = result.warning
      await this.persist(this.db)
    }
    this.warning = [this.warning, ...new Set(notes)].filter(Boolean).join(' ')
  }
  private async modify(
    a: Extract<
      Action,
      {
        kind:
          | 'profile'
          | 'select'
          | 'deleteProfile'
          | 'toggle'
          | 'remove'
          | 'verify'
          | 'review'
          | 'restore'
          | 'deleteBackup'
      }
    >,
  ) {
    const next = structuredClone(this.db)
    if (a.kind === 'profile') {
      const id = editProfile(next.profiles, a.name, a.id, a.duplicate)
      if (!a.id) next.current = id
    } else if (a.kind === 'select') {
      next.current = profile(next.profiles, a.id).id
    } else if (a.kind === 'deleteProfile') {
      if (a.id === 'vanilla') throw Error('Vanilla is protected.')
      profile(next.profiles, a.id)
      next.profiles = next.profiles.filter((p) => p.id !== a.id)
      if (next.current === a.id) next.current = next.profiles.find((p) => p.id !== 'vanilla')?.id || 'vanilla'
    } else if (a.kind === 'toggle') {
      const current = profile(next.profiles, next.current)
      if (current.id === 'vanilla') throw Error('Choose an editable profile first.')
      if (current.enabled.includes(a.id)) current.enabled = current.enabled.filter((i) => i !== a.id)
      else {
        if (!this.files.some((item) => item.id === a.id && item.supported && !item.missing))
          throw Error('This archive is not supported for repacking.')
        current.enabled.push(a.id)
      }
    }
    await this.persist(next)
  }

  private async launch(confirmed: boolean) {
    await this.check()
    if (this.phase === 'changed' || this.phase === 'recovery' || (await this.backups.interruption()))
      throw Error('Resolve archive changes in Backups before playing.')
    if (!confirmed && pending(this.active.enabled, this.applied))
      throw Error('Repack or confirm that you want to launch with the previous configuration.')
    const game = await gamePath(this.db.paths.game)
    if (game !== this.db.paths.game) throw Error('The game path changed. Check Settings.')
    await idle()
    await this.host.launch(join(game, 'GRB.exe'))
  }
  private async repack() {
    await this.check()
    const ids = this.active.enabled
    if (this.phase === 'changed' || this.phase === 'recovery')
      throw Error('Check the original archives in Backups before repacking.')
    if (!pending(ids, this.applied)) return
    const plan = planRepack(this.files, ids, this.activeFiles)
    if (ids.length === 0) {
      await this.engine.restore()
    } else {
      if (!this.libraryAvailable || plan.problem)
        throw Error(plan.problem || 'Check the library location in Settings.')
      await this.engine.install(plan, this.db.paths.mods)
    }
    await this.backups.markOriginalsVerified(plan.affected)
    await this.check()
  }

  async update(action: Action<string>): Promise<Dashboard> {
    const account = this.host.account
    if (action.kind === 'state') return this.state()
    this.warning = ''
    const repair = await this.backups.interruption()
    if (repair && !(action.kind === 'restore' && action.id === repair.id))
      throw Error('Finish the interrupted full restore in Backups first.')
    try {
      switch (action.kind) {
        case 'select':
        case 'toggle':
        case 'profile':
        case 'deleteProfile':
          await this.modify(action)
          break
        case 'path':
          await this.changePath(action.field, action.reset)
          break
        case 'refresh':
          await this.refresh(true)
          break
        case 'import':
          await this.import(action.keepCopy, action.files)
          break
        case 'remove': {
          const item = this.files.find((f) => f.id === action.id)
          if (
            !item ||
            item.missing ||
            this.db.profiles.some((p) => p.enabled.includes(action.id)) ||
            this.applied.includes(action.id)
          )
            throw Error('Disable this mod in every profile and repack before removing it.')
          const path = join(this.db.paths.mods, safeSegment(item.filename))
          if ((await hash(path)) !== item.id) throw Error('The archive changed. Refresh the library.')
          await this.host.trash(path)
          await this.refresh(false)
          break
        }
        case 'toolkit': {
          const path = (await this.host.choose('toolkit'))[0]
          if (path) {
            await this.engine.setup(path)
            await this.refresh(false)
          }
          break
        }
        case 'saveKey':
          await account.connect(action.key)
          await this.refresh(true)
          break
        case 'importKey': {
          const path = (await this.host.choose('key'))[0]
          if (path) {
            await account.importKey(path)
            await this.refresh(true)
          }
          break
        }
        case 'forgetKey':
          await account.remove()
          break
        case 'testKey':
          await account.test()
          break
        case 'bookmark': {
          if (!account.client.hasKey) throw Error('Connect Nexus Mods first.')
          const saved = this.db.saved.filter((m) => m.modId !== action.id)
          if (saved.length === this.db.saved.length) saved.unshift(account.client.lookup(action.id))
          await this.persist({ ...this.db, saved })
          break
        }
        case 'launch':
          await this.launch(action.confirmed === true)
          break
        case 'repack':
          await this.validateFolders(this.db.paths)
          await this.repack()
          if (action.launch) await this.launch(false)
          break
        case 'full':
          await this.validateFolders(this.db.paths)
          await this.backups.create()
          break
        case 'verify':
          await this.backups.verify(action.id)
          break
        case 'review':
          await this.backups.review(action.id)
          break
        case 'restore':
          await this.validateFolders(this.db.paths)
          if (action.id === 'auto') {
            await this.engine.restore()
            await this.backups.markOriginalsVerified(this.activeFiles)
          } else await this.backups.restore(action.id)
          await this.check()
          break
        case 'deleteBackup':
          await this.backups.remove(action.id)
          break
        default:
          throw Error('Unknown operation.')
      }
      return await this.state()
    } catch (e) {
      if (['restore', 'repack', 'launch'].includes(action.kind)) await this.check()
      throw e
    }
  }
}
