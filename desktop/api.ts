export type Sort = 'popular' | 'downloads' | 'createdAt' | 'updatedAt' | 'endorsements'
export interface Search {
  text: string
  category: string
  sort: Sort
  page: number
}

export interface Mod {
  modId: number
  name: string
  author: string
  summary: string
  downloads: number
  endorsements: number
  version: string
  updatedAt: string
  thumbnailLargeUrl: string
  pictureUrl: string
  modCategory: { name: string } | null
}

export interface Page {
  nodes: Mod[]
  totalCount: number
}
export interface Group {
  path: string
  target: string
  files: string[]
}
export interface Preview {
  id: string
  name: string
  groups: Group[]
  ignored: number
  bytes: number
}

export interface FileRecord {
  name: string
  target: string
  hash: string
  original?: string
}
export interface LocalMod {
  id: string
  name: string
  mod?: Mod
  enabled: boolean
  files: FileRecord[]
  bytes: number
}
export interface Library {
  root: string
  toolkit: string
  saved: Mod[]
  mods: LocalMod[]
  pending: string[]
}
export interface State extends Library {
  hasKey: boolean
  location: string
  targets: string[]
}
export interface Profile {
  id: string
  name: string
  enabled: string[]
}
export type ArchiveAction = 'open' | 'show' | 'copy'
export type Inspection = GearInfo | { variations: string[] } | { problem: string }
export interface GearInfo {
  mainAssets?: number
  animationRecords?: number
  addedTables: number
  tables: number
  assets: number
  bytes: number
  targets: Record<string, string>
  nested: string[]
  names: string[]
}
export interface Archive {
  problem?: string
  gear?: GearInfo
  variations?: string[]
  id: string
  filename: string
  name: string
  version: string
  size: number
  supported: boolean
  missing?: boolean
  mod?: Mod
  duplicates?: number
  updateVersion?: string
}
export type Folder = 'game' | 'mods' | 'backups'
export type Paths = Record<Folder, string>
export interface BackupInfo {
  id: string
  date: string
  files: string[]
  size: number
  status: 'verified' | 'unchecked' | 'damaged'
}
export interface Dashboard {
  paths: Paths
  defaults: Paths
  toolkit: boolean
  libraryAvailable: boolean
  profiles: Profile[]
  current: string
  archives: Archive[]
  applied: string[]
  repackFiles: string[]
  repackProblem?: string
  space: { work: number; game: number; backup: number }
  activeFiles: string[]
  phase: 'clean' | 'installed' | 'recovery' | 'changed'
  saved: Mod[]
  hasKey: boolean
  premium?: boolean
  keyError?: string
  backups: BackupInfo[]
  fullBytes: number
  fullCount: number
  backupFree: number
  repair?: string
  warning?: string
  review?: { id: string; files: string[]; bytes: number }
}
export interface InstallProgress {
  step: number
  label: string
}
export type Action<Source = File> =
  | { kind: 'state' | 'refresh' | 'toolkit' | 'forgetKey' | 'testKey' | 'importKey' | 'full' }
  | { kind: 'import'; keepCopy: boolean; files?: Source[] }
  | { kind: 'path'; field: Folder; reset?: boolean }
  | { kind: 'saveKey'; key: string }
  | { kind: 'bookmark'; id: number }
  | {
      kind:
        'select' | 'deleteProfile' | 'toggle' | 'remove' | 'verify' | 'review' | 'restore' | 'deleteBackup'
      id: string
    }
  | { kind: 'profile'; name: string; id?: string; duplicate?: string }
  | { kind: 'repack'; launch: boolean }
  | { kind: 'launch'; confirmed?: boolean }
export type Destination = 'wiki' | 'nexus' | 'getToolkit' | 'mod' | 'files' | 'apiKey' | Folder
export type UpdateCommand =
  'state' | 'check' | 'download' | 'install' | 'release' | 'portable' | 'automatic' | 'previews'
export interface ReleaseInfo {
  version: string
  preview: boolean
  notes: string
  date: string
  bytes: number
  attested: boolean
}
export interface UpdateState {
  version: string
  enabled: boolean
  installed: boolean
  automatic: boolean
  previews: boolean
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing'
  release?: ReleaseInfo
  percent?: number
  error?: string
}
export interface Bridge {
  updates: (command: UpdateCommand, value?: boolean) => Promise<UpdateState>
  onUpdates: (listener: (state: UpdateState) => void) => () => void
  archive: (action: ArchiveAction, id: string) => Promise<void>
  onProgress: (listener: (event: InstallProgress) => void) => () => void
  update: (action: Action) => Promise<Dashboard>
  open: (dest: Destination, id?: number) => Promise<void>
  search: (q: Search) => Promise<Page>
  categories: () => Promise<string[]>
  description: (id: number) => Promise<string>
}
