import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen,
  Bookmark,
  Boxes,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Compass,
  FileArchive,
  FolderSync,
  LoaderCircle,
  Play,
  Plus,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react'
import type { Dashboard, InstallProgress, UpdateState } from '../desktop/api'
import { api, message, Modal } from './shared'
import { pages, descriptionOfApplied, mods, type View, type Screen, type Popup } from './model'
import { Browse } from './browse'
import { Library, Backups, SettingsPage, Wiki } from './workspace'
import { Dialogs } from './dialogs'
import '@fontsource-variable/inter'
import '@fontsource/anton/latin-400.css'
import './styles.css'
import './manager.css'
import emblem from './assets/emblem.svg'

function App() {
  const [updates, setUpdates] = useState<UpdateState>()
  const [data, set] = useState<Dashboard>()
  const [screen, setScreen] = useState<Screen>('library')
  const [modal, overlay] = useState<Popup>()
  const [menu, expand] = useState<'profile' | 'launch'>()
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [progress, stage] = useState<InstallProgress>()
  const [notice, notify] = useState<{ text: string; error?: boolean }>()
  const main = useRef<HTMLElement>(null)
  const scroll = () => main.current?.scrollTo(0, 0)
  const go = (target: Screen) => {
    if (busy) return
    setDragging(false)
    expand(undefined)
    overlay(undefined)
    notify(undefined)
    setScreen(target)
    scroll()
  }
  const show = (popup?: Popup) => {
    if (busy) return
    notify(undefined)
    expand(undefined)
    overlay(popup)
  }
  const fail = (e: unknown) => notify({ text: message(e), error: true })
  const act: View['act'] = async (a, success, after) => {
    if (busy) return
    expand(undefined)
    notify(undefined)
    setBusy(true)
    stage(undefined)
    try {
      const next = await api.update(a)
      set(next)
      overlay(undefined)
      if (a.kind === 'state')
        setScreen(
          next.repair || next.phase === 'recovery' || next.phase === 'changed'
            ? 'backups'
            : !next.paths.game || !next.toolkit
              ? 'settings'
              : 'library',
        )
      if (success) notify({ text: success })
      after?.(next)
    } catch (e) {
      if (a.kind !== 'state')
        await api
          .update({ kind: 'state' })
          .then(set)
          .catch(() => {})
      if (!['profile', 'saveKey', 'importKey'].includes(a.kind)) overlay(undefined)
      fail(e)
    } finally {
      setBusy(false)
      stage(undefined)
    }
  }
  useEffect(() => {
    const stopUpdates = api.onUpdates(setUpdates)
    api.updates('state').then(setUpdates).catch(fail)
    const stop = api.onProgress(stage)
    act({ kind: 'state' })
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.menuHost')) expand(undefined)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(undefined)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', key)
    return () => {
      stop()
      stopUpdates()
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', key)
    }
  }, [])
  useEffect(() => {
    if (!notice || notice.error) return
    const id = setTimeout(() => notify(undefined), 3500)
    return () => clearTimeout(id)
  }, [notice])
  const toast = notice && (
    <div className={'notice' + (notice.error ? ' error' : '')} role="status">
      {notice.error ? <TriangleAlert /> : <Check />}
      <span>{notice.text}</span>
      <button className="icon" title="Dismiss" onClick={() => notify(undefined)}>
        <X />
      </button>
    </div>
  )
  if (!data)
    return (
      <div className="progress">
        {notice ? (
          toast
        ) : (
          <>
            <LoaderCircle /> Checking your workspace…
          </>
        )}
      </div>
    )
  const current = data.profiles.find((p) => p.id === data.current)!
  const canDrop =
    screen === 'library' && data.toolkit && !busy && !modal && data.libraryAvailable && !data.repair
  const previewDrop = (event: React.DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = canDrop ? 'copy' : 'none'
    setDragging(!!canDrop)
  }
  const drop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragging(false)
    if (!canDrop) return
    const files = Array.from(event.dataTransfer.files)
    if (!files.length || files.some((f) => !/\.(zip|rar|7z)$/i.test(f.name))) {
      fail('Drop ZIP, RAR or 7z archive files only.')
      return
    }
    show({ type: 'import', files })
  }
  const pending =
    current.enabled.length !== data.applied.length || current.enabled.some((id) => !data.applied.includes(id))
  const blocked = !!data.repair || ['changed', 'recovery'].includes(data.phase)
  const setup = !data.toolkit || !data.paths.game
  const view: View = {
    updates,
    updateApp: (action, value) => {
      notify(undefined)
      void api.updates(action, value).catch(fail)
    },
    data,
    current,
    pending,
    blocked,
    act,
    go,
    show,
    busy,
    archive: async (action, id) => {
      try {
        await api.archive(action, id)
        if (action === 'copy') notify({ text: 'Archive path copied' })
        else notify(undefined)
      } catch (e) {
        fail(e)
      }
    },
    open: (dest, id) => api.open(dest, id).catch(fail),
  }
  const nav = (target: Screen, icon: ReactNode, count?: number) => (
    <button
      aria-label={pages[target]}
      aria-current={screen === target ? 'page' : undefined}
      disabled={busy}
      className={'navItem' + (target === screen ? ' active' : '')}
      onClick={() => go(target)}
    >
      {icon}
      {pages[target]}
      {count ? <span className="badge">{count}</span> : null}
      {target === 'settings' &&
        (updates?.release ? (
          <span title="App update available" className="dot updateDot" />
        ) : (
          setup && <span className="dot" title="Finish setup" />
        ))}
    </button>
  )
  const launch = () => (pending ? show({ type: 'launch' }) : act({ kind: 'launch' }))
  const repack = (launch: boolean) => show({ type: 'repack', launch })
  const canBuild =
    !!data.paths.game && (!current.enabled.length || data.toolkit) && !blocked && !data.repackProblem
  const action = blocked
    ? () => go('backups')
    : data.repackProblem && pending
      ? () => go('library')
      : !data.paths.game || (pending && !canBuild)
        ? () => go('settings')
        : pending
          ? () => repack(true)
          : launch
  const applied = descriptionOfApplied(data)
  const save = (id: number) =>
    act(
      { kind: 'bookmark', id },
      data.saved.some((m) => m.modId === id) ? 'Removed from Saved' : 'Added to Saved',
    )
  const working = (
    <div className="working" role="status">
      <div>
        <LoaderCircle />
        {progress?.label || 'Working…'}
      </div>
      {!!progress?.step && <progress max={7} value={progress.step} />}
    </div>
  )
  return (
    <div className="app" onDragOver={(e) => e.preventDefault()} onDrop={(e) => e.preventDefault()}>
      <aside>
        <div className="brand">
          <img className="emblem" src={emblem} alt="" />
          <div>
            GRB<span>MOD MANAGER</span>
          </div>
        </div>
        <nav>
          <h4>Workspace</h4>
          {nav('library', <Boxes />, data.archives.length)}
          {nav('backups', <ShieldCheck />)}
          {data.hasKey && (
            <>
              <div className="divider" />
              <h4>Nexus Mods</h4>
              {nav('discover', <Compass />)}
              {nav('saved', <Bookmark />, data.saved.length)}
            </>
          )}
        </nav>
        <div className="sidebarBottom">
          {nav('wiki', <BookOpen />)}
          {nav('settings', <Settings />)}
        </div>
        <div className="menuHost profileHost">
          <button
            disabled={busy}
            aria-label="Switch profile"
            aria-expanded={menu === 'profile'}
            className="profilePicker"
            onClick={() => expand(menu === 'profile' ? undefined : 'profile')}
          >
            <span className="avatar">
              <Users />
            </span>
            <span className="flex">
              <b>{current.name}</b>
              <small>{mods(current.enabled.length)} enabled</small>
            </span>
            <ChevronsUpDown />
          </button>
          {menu === 'profile' && (
            <div className="menu profileMenu">
              <h4>Switch profile</h4>
              <div className="choices">
                {data.profiles.map((p) => (
                  <button key={p.id} onClick={() => act({ kind: 'select', id: p.id })}>
                    <span className="flex">{p.name}</span>
                    {current.id === p.id && <Check />}
                  </button>
                ))}
              </div>
              <hr />
              <button onClick={() => show({ type: 'edit' })}>
                <Plus /> New profile
              </button>
              <button onClick={() => show({ type: 'profiles' })}>
                <SlidersHorizontal /> Manage profiles
              </button>
            </div>
          )}
        </div>
      </aside>
      <div className="content">
        <header>
          <div className="pageTitle">
            <h1>{pages[screen]}</h1>
          </div>
          <div className="gameState" title={'Applied configuration · ' + applied}>
            <b className={pending || blocked ? 'amber' : ''}>
              {blocked
                ? 'Check backups'
                : pending && data.repackProblem
                  ? 'Repack blocked'
                  : pending
                    ? 'Repack needed'
                    : 'Up to date'}
            </b>
            <small>Applied · {applied}</small>
          </div>
          <div className={'menuHost split' + (blocked || pending ? ' dirty' : '')}>
            <button className="mainAction" disabled={busy} onClick={action}>
              {blocked ? (
                <>
                  <TriangleAlert /> Backups
                </>
              ) : pending && data.repackProblem ? (
                <>
                  <TriangleAlert /> Check mods
                </>
              ) : !data.paths.game || (pending && !canBuild) ? (
                <>
                  <Settings /> Setup required
                </>
              ) : pending ? (
                <>
                  <FolderSync /> Repack &amp; Launch
                </>
              ) : (
                <>
                  <Play fill="currentColor" />
                  Launch Game
                </>
              )}
            </button>
            <button
              aria-label="Launch options"
              aria-expanded={menu === 'launch'}
              disabled={busy}
              onClick={() => expand(menu === 'launch' ? undefined : 'launch')}
            >
              <ChevronDown />
            </button>
            {menu === 'launch' && (
              <div className="menu launchMenu">
                <button disabled={!data.paths.game || blocked} onClick={launch}>
                  <Play /> Launch Game
                </button>
                <button disabled={!canBuild || !pending} onClick={() => repack(true)}>
                  <FolderSync /> Repack &amp; Launch
                </button>
                <button disabled={!canBuild || !pending} onClick={() => repack(false)}>
                  <Boxes /> Repack
                </button>
              </div>
            )}
          </div>
        </header>
        <main
          ref={main}
          onDragEnter={previewDrop}
          onDragOver={previewDrop}
          onDrop={drop}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
              setDragging(false)
          }}
        >
          {dragging && canDrop && (
            <div className="dropPrompt" role="status">
              <FileArchive />
              <b>Drop archives to import</b>
              <span>ZIP, RAR or 7z</span>
            </div>
          )}
          {blocked && screen !== 'backups' && (
            <button className="reminder alert" onClick={() => go('backups')}>
              <TriangleAlert /> Check your game archives in Backups before playing.
            </button>
          )}
          {data.warning && (
            <div className="note">
              <TriangleAlert />
              {data.warning}
            </div>
          )}
          <fieldset className="page" disabled={busy}>
            {screen === 'library' && <Library {...view} />}
            {screen === 'settings' && <SettingsPage {...view} />}
            {screen === 'wiki' && <Wiki {...view} />}
            {screen === 'backups' && (
              <Backups
                {...view}
                review={(b) =>
                  act({ kind: 'review', id: b.id }, undefined, () => overlay({ type: 'restore', backup: b }))
                }
              />
            )}
            {(screen === 'discover' || screen === 'saved') && data.hasKey && (
              <Browse
                key={screen}
                screen={screen}
                saved={data.saved}
                save={save}
                details={(mod) => show({ type: 'details', mod })}
                top={scroll}
                browseAll={() => go('discover')}
              />
            )}
          </fieldset>
        </main>
      </div>
      {modal ? (
        <Dialogs key={modal.type} {...view} popup={modal} toast={toast} working={working} save={save} />
      ) : busy ? (
        <Modal title="Please wait" close={() => {}} busy>
          {working}
        </Modal>
      ) : (
        toast
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
