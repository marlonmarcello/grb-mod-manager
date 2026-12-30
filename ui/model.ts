import type {
  Action,
  Archive,
  UpdateState,
  UpdateCommand,
  Bridge,
  BackupInfo,
  Dashboard,
  Destination,
  Mod,
  Profile,
} from '../desktop/api'
export const pages = {
  library: 'Library',
  backups: 'Backups',
  discover: 'Discover',
  saved: 'Saved',
  wiki: 'Wiki',
  settings: 'Settings',
}
export type Screen = keyof typeof pages
export type Popup =
  | { type: 'updates' | 'profiles' | 'nexus' | 'forget' | 'full' | 'launch' | 'auto' }
  | { type: 'import'; files?: File[] }
  | { type: 'edit'; profile?: Profile; duplicate?: boolean }
  | { type: 'deleteProfile'; profile: Profile }
  | { type: 'remove'; archive: Archive }
  | { type: 'repack'; launch: boolean }
  | { type: 'restore' | 'deleteBackup'; backup: BackupInfo }
  | { type: 'details'; mod: Mod; archive?: undefined }
  | { type: 'details'; mod?: Mod; archive: Archive }

export interface View {
  updates?: UpdateState
  updateApp: (action: UpdateCommand, value?: boolean) => void
  data: Dashboard
  current: Profile
  pending: boolean
  blocked: boolean
  busy: boolean
  act: (action: Action, success?: string, onDone?: (state: Dashboard) => void) => void
  go: (screen: Screen) => void
  show: (popup?: Popup) => void
  archive: Bridge['archive']
  open: (destination: Destination, id?: number) => void
}
export const mods = (n: number) => n + ' mod' + (n === 1 ? '' : 's')
export function descriptionOfApplied(state: Dashboard) {
  if (state.repair || state.phase === 'recovery') return 'Recovery required'
  if (state.phase === 'changed') return 'Files changed'
  if (!state.applied.length) return 'Vanilla'
  const matches = state.profiles.filter(
    (p) => p.enabled.length === state.applied.length && p.enabled.every((id) => state.applied.includes(id)),
  )
  return (matches.find((p) => p.id === state.current) || matches[0])?.name || mods(state.applied.length)
}
