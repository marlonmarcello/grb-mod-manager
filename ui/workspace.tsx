import { useState } from 'react'
import {
  Anvil,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Check,
  CircleCheck,
  FileArchive,
  FolderOpen,
  Gamepad2,
  HardDrive,
  KeyRound,
  LibraryBig,
  LockKeyhole,
  Plus,
  RotateCw,
  Search,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import type { BackupInfo, Folder } from '../desktop/api'
import { UpdatePanel, UpdatePreferences } from './updates'
import { bytes, Cover } from './shared'
import { mods, type View } from './model'

export function Library({ data, current, show, go, act, open }: View) {
  const [query, search] = useState('')
  const items = data.archives.filter((a) =>
    [a.name, a.filename, a.mod?.author].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  const locked = current.id === 'vanilla' || !data.toolkit
  return (
    <>
      <div className="toolbar">
        <label className="search">
          <Search />
          <input
            aria-label="Search library"
            type="search"
            placeholder="Search your library"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="icon" title="Open mod folder" onClick={() => open('mods')}>
          <FolderOpen />
        </button>
        <button className="secondary" onClick={() => act({ kind: 'refresh' }, 'Library refreshed')}>
          <RotateCw /> Refresh
        </button>
        <button
          className="primary"
          disabled={!data.libraryAvailable || !data.toolkit}
          onClick={() => show({ type: 'import' })}
        >
          <Plus /> Import mods
        </button>
      </div>
      {!data.toolkit && data.archives.length > 0 && (
        <button className="reminder alert" onClick={() => go('settings')}>
          <TriangleAlert /> Set up AnvilToolkit in Settings to import and repack mods. <ArrowRight />
        </button>
      )}
      {data.repackProblem && (
        <div role="alert" className="note modProblem">
          <TriangleAlert />
          <div>
            <b>Repack blocked</b>
            <div>{data.repackProblem}</div>
          </div>
        </div>
      )}
      <div className="profileSummary">
        <b>{current.name}</b>
        <span>·</span>
        {!data.toolkit ? (
          <>
            <LockKeyhole /> Set up AnvilToolkit to enable mods.
          </>
        ) : locked ? (
          <>
            <LockKeyhole /> Read-only profile. Switch profiles to enable mods.
          </>
        ) : (
          <>{mods(current.enabled.length)} enabled · Changes apply when you repack.</>
        )}
      </div>
      {!data.toolkit && !data.archives.length ? (
        <div className="empty libraryEmpty">
          <div className="bigIcon">
            <Boxes />
          </div>
          <h2>Set up AnvilToolkit first</h2>
          <p>
            The manager needs AnvilToolkit to inspect and repack mods. Choose the original AnvilToolkit 1.3.7
            ZIP in Settings to unlock imports and drag and drop.
          </p>
          <button className="primary" onClick={() => go('settings')}>
            Set up AnvilToolkit <ArrowRight />
          </button>
        </div>
      ) : items.length ? (
        <div className="modTable">
          <div className="modRecord gridHead">
            <span>Enabled</span>
            <span>Mod</span>
            <span>Version</span>
            <span>Size</span>
            <span>Status</span>
          </div>
          {items.map((a) => {
            const enabled = current.enabled.includes(a.id)
            const applied = data.applied.includes(a.id)
            const detail = a.mod && data.hasKey
            const used = data.profiles.some((p) => p.enabled.includes(a.id)) || applied
            const reason = a.missing
              ? 'Place the archive back in the mod folder and refresh.'
              : a.variations
                ? 'Choose one variation and import a ZIP containing only that version.'
                : !a.supported
                  ? a.problem || 'This archive has no verified repack support.'
                  : ''
            return (
              <div className="modRecord" key={a.id}>
                <button
                  className="switch"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={'Enable ' + a.name}
                  title={reason || a.name}
                  disabled={locked || (!enabled && !a.supported)}
                  onClick={() => act({ kind: 'toggle', id: a.id })}
                >
                  <i />
                </button>
                <div className="modName">
                  <div className="thumb">{detail ? <Cover mod={a.mod} /> : <FileArchive />}</div>
                  <div className="flex">
                    <h3 title={a.name}>
                      <button
                        onClick={() => show({ type: 'details', mod: detail ? a.mod : undefined, archive: a })}
                      >
                        {a.name}
                      </button>
                    </h3>
                    <p title={a.filename}>
                      {detail ? 'by ' + a.mod!.author + ' · ' : ''}
                      {a.gear
                        ? a.gear.tables
                          ? 'Gear · '
                          : a.gear.animationRecords
                            ? 'Animations · '
                            : 'Resources · '
                        : ''}
                      {a.filename}
                      {a.duplicates ? ' · ' + a.duplicates + ' duplicate(s)' : ''}
                    </p>
                  </div>
                </div>
                <span>
                  {a.version || '—'}
                  {detail && a.updateVersion && (
                    <small>
                      <button className="link" onClick={() => open('files', a.mod!.modId)}>
                        Get {a.updateVersion}
                      </button>
                    </small>
                  )}
                </span>
                <span>{a.missing ? '—' : bytes(a.size)}</span>
                <span
                  className={
                    'rowStatus ' + (reason || enabled !== applied ? 'amber' : applied ? 'green' : '')
                  }
                  title={reason}
                >
                  {a.missing
                    ? 'Missing'
                    : a.variations
                      ? 'Choose one'
                      : !a.supported
                        ? 'Unsupported'
                        : enabled !== applied
                          ? enabled
                            ? 'To enable'
                            : 'To disable'
                          : applied
                            ? 'Applied'
                            : 'Ready'}
                </span>
                <button
                  className="icon"
                  disabled={used || !!a.missing}
                  title={used ? 'In use by a profile or game' : 'Remove ' + a.name}
                  onClick={() => show({ type: 'remove', archive: a })}
                >
                  <Trash2 />
                </button>
                {a.variations && (
                  <div role="alert" className="note variationWarning">
                    <TriangleAlert />
                    <div>
                      <b>Possible mod variations detected</b>
                      <div>
                        Two files in this ZIP change the same target. Choose one variation and import a new
                        ZIP with that version and any shared files.
                      </div>
                      <details>
                        <summary>Show conflicting files</summary>
                        {a.variations.map((file, i) => (
                          <div key={i}>{file}</div>
                        ))}
                      </details>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="empty libraryEmpty">
          <div className="bigIcon">
            <Boxes />
          </div>
          <h2>{query ? 'No matching mods' : 'Your library is empty'}</h2>
          <p>
            {query
              ? 'Try a different title or file name.'
              : 'Drop ZIP, RAR or 7z files here, or choose Import mods. Your profiles share this library.'}
          </p>
          {query ? (
            <button className="secondary" onClick={() => search('')}>
              Clear search
            </button>
          ) : (
            <button className="secondary" onClick={() => open('mods')}>
              <FolderOpen /> Open mod folder
            </button>
          )}
        </div>
      )}
    </>
  )
}

export function SettingsPage({ data, open, act, show, go, updates, updateApp }: View) {
  const folder = (field: Folder, label: string, icon: React.ReactNode) => {
    const path = data.paths[field]
    const suggested = data.defaults[field]
    return (
      <section className="configRow">
        <div className="well">{icon}</div>
        <div className="flex">
          <h3>
            {label}
            {!path ? (
              <span className="tag warn">Required</span>
            ) : (
              path === suggested && <span className="hint">{field === 'game' ? 'Detected' : 'Default'}</span>
            )}
          </h3>
          {path ? <p className="pathText">{path}</p> : <p>Select the folder that contains GRB.exe.</p>}
          {path !== suggested && suggested && (
            <button className="link" onClick={() => act({ kind: 'path', field, reset: true })}>
              Use {field === 'game' ? 'detected game' : 'default folder'}
            </button>
          )}
        </div>
        {path && (
          <button className="icon" title={'Open ' + label.toLowerCase()} onClick={() => open(field)}>
            <FolderOpen />
          </button>
        )}
        <button
          className="secondary"
          aria-label={'Choose ' + label.toLowerCase()}
          onClick={() => act({ kind: 'path', field })}
        >
          Browse
        </button>
      </section>
    )
  }
  return (
    <div className="panelPage">
      {updates?.release && <UpdatePanel state={updates} review={() => show({ type: 'updates' })} />}
      <div className="sectionHead">
        <h2>Game setup</h2>
        {data.toolkit && data.paths.game && (
          <button className="link" onClick={() => go('library')}>
            Go to Library <ArrowRight />
          </button>
        )}
      </div>
      <div className="panel">
        {folder('game', 'Game folder', <Gamepad2 />)}
        <section className={'configRow ' + (!data.toolkit ? 'needed' : '')}>
          <div className="well">
            <Anvil />
          </div>
          <div className="flex">
            <h3>
              AnvilToolkit{' '}
              {data.toolkit ? (
                <span className="tag">
                  <Check />
                  1.3.7 ready
                </span>
              ) : (
                <span className="tag warn">Required</span>
              )}
            </h3>
            <p>
              {data.toolkit
                ? 'Managed by GRB Mod Manager. The original download is no longer needed.'
                : 'Choose the original 1.3.7 ZIP to import and repack mods. No manual extraction is needed.'}
            </p>
            <button className="link" onClick={() => open('getToolkit')}>
              Get AnvilToolkit <ArrowUpRight />
            </button>
          </div>
          <button className={data.toolkit ? 'secondary' : 'primary'} onClick={() => act({ kind: 'toolkit' })}>
            <FileArchive />
            {data.toolkit ? 'Replace ZIP' : 'Choose toolkit ZIP'}
          </button>
        </section>
      </div>
      <div className="sectionHead">
        <h2>Storage</h2>
        <span>Optional</span>
      </div>
      <div className="panel">
        {folder('mods', 'Mod library', <LibraryBig />)}
        {folder('backups', 'Backup folder', <ShieldCheck />)}
      </div>
      <p className="caption">
        Changing a location leaves existing files in their original folder. Select the original path again to
        reconnect them.
      </p>
      <div className="sectionHead">
        <h2>Nexus Mods</h2>
        <span>Optional</span>
      </div>
      <div className="panel">
        <section className="configRow">
          <div className="well">
            <KeyRound />
          </div>
          <div className="flex">
            <h3>
              API key{' '}
              {data.hasKey && (
                <span className="tag">
                  <Check />
                  {data.premium === undefined ? 'Key saved' : data.premium ? 'Premium' : 'Connected'}
                </span>
              )}
            </h3>
            <p>
              {data.keyError ||
                (data.hasKey
                  ? 'Stored using Windows encryption. Refresh the library to match archives with Nexus.'
                  : 'Connect to browse mods, save favourites and identify imported archives.')}
            </p>
            {data.hasKey && (
              <button className="link" onClick={() => act({ kind: 'testKey' }, 'Nexus connection verified')}>
                Test connection
              </button>
            )}
            {(data.hasKey || data.keyError) && (
              <button className="link removeKey" onClick={() => show({ type: 'forget' })}>
                Remove key
              </button>
            )}
          </div>
          <button className="secondary" onClick={() => show({ type: 'nexus' })}>
            {data.hasKey ? 'Replace key' : 'Connect Nexus'}
          </button>
        </section>
      </div>
      {updates && <UpdatePreferences state={updates} send={updateApp} />}
    </div>
  )
}

export function Backups({
  data,
  act,
  open,
  show,
  blocked,
  review,
}: View & { review: (b: BackupInfo) => void }) {
  const running = data.repair
  const active = data.phase !== 'clean'
  return (
    <div className="panelPage">
      {blocked && (
        <div className="note">
          <TriangleAlert />
          {running
            ? 'A full restore was interrupted. Resume it before playing.'
            : data.phase === 'changed'
              ? 'Game files changed outside the manager. Check the backup before restoring. Automatic restore will preserve unknown edits.'
              : 'The previous operation was interrupted. Restore the automatic backup before playing.'}
        </div>
      )}
      <div className="sectionHead">
        <h2>Archive protection</h2>
        <button className="link" onClick={() => open('backups')}>
          Open backup folder <FolderOpen />
        </button>
      </div>
      <div className="panel">
        <section className="configRow">
          <div className="well good">
            <ShieldCheck />
          </div>
          <div className="flex">
            <h3>
              Automatic backups <span className="tag">Always on</span>
            </h3>
            <p>
              The manager saves each original archive before changing it for the first time. All profiles
              share these backups. Character and save data are separate.
            </p>
          </div>
        </section>
        <section className="configRow">
          <div className="well">
            <HardDrive />
          </div>
          <div className="flex">
            <h3>
              Full archive backup <span className="hint">Optional</span>
            </h3>
            <p>
              {data.fullCount ? (
                <>
                  All {data.fullCount} game archives require about <b>{bytes(data.fullBytes)}</b>. You have{' '}
                  {bytes(data.backupFree)} free in your backup location.
                </>
              ) : (
                'Choose a game folder to calculate the space required.'
              )}
            </p>
          </div>
          <button
            className="secondary"
            disabled={blocked || !data.fullCount || data.fullBytes > data.backupFree}
            onClick={() => show({ type: 'full' })}
          >
            <Plus /> Full backup
          </button>
        </section>
      </div>
      <div className="sectionHead">
        <h2>Backup history</h2>
      </div>
      {!data.backups.length && (
        <div className="empty">
          <ShieldCheck />
          <h3>No backups yet</h3>
          <p>Your first repack will create one automatically.</p>
        </div>
      )}
      {data.backups.map((b) => {
        const auto = b.id === 'auto'
        return (
          <div className="backupItem panel" key={b.id}>
            <section className="configRow">
              <div className="flex">
                <h3>
                  {auto ? 'Automatic · Original archives' : 'Full archive backup'}
                  {b.status === 'verified' ? (
                    <span className="tag">
                      <CircleCheck /> Verified
                    </span>
                  ) : b.status === 'damaged' ? (
                    <span className="tag warn">Check files</span>
                  ) : null}
                </h3>
                <p>
                  {b.date ? new Date(b.date).toLocaleString() : 'Unknown date'} · {b.files.length} files ·{' '}
                  {bytes(b.size)}
                </p>
                <details>
                  <summary>View files</summary>
                  <div className="paths">
                    {b.files.map((n) => (
                      <div key={n}>{n}</div>
                    ))}
                  </div>
                </details>
              </div>
              <button
                className="subtle"
                disabled={!!running}
                onClick={() => act({ kind: 'verify', id: b.id }, 'Backup verified')}
              >
                Verify
              </button>
              <button
                className="secondary"
                disabled={running ? running !== b.id : auto && !active}
                onClick={() =>
                  auto
                    ? show({ type: 'auto' })
                    : running
                      ? act({ kind: 'restore', id: b.id }, 'Restore completed')
                      : review(b)
                }
              >
                {running === b.id ? 'Resume restore' : auto && !active ? 'Originals in use' : 'Restore'}
              </button>
              {!auto && (
                <button
                  className="icon"
                  title="Delete full backup"
                  disabled={!!running}
                  onClick={() => show({ type: 'deleteBackup', backup: b })}
                >
                  <Trash2 />
                </button>
              )}
            </section>
          </div>
        )
      })}
    </div>
  )
}

export function Wiki({ open, go }: View) {
  const topics = [
    [
      'Getting started',
      'Choose your game folder and the AnvilToolkit 1.3.7 ZIP in Settings. The manager includes the .NET runtime for repacking. You can leave the suggested storage folders in place. Nexus is optional.',
    ],
    [
      'Importing mods',
      'Drop ZIP, RAR or 7z files on the Library page or choose Import mods. Archives move into the library by default. Select “Keep a copy in the original location” to keep your download too. If you add files directly to the library folder, click Refresh. Duplicate archives appear once.',
    ],
    [
      'Finding an archive',
      'Click any mod name in the Library to check compatibility, open the archive, select it in File Explorer or copy its full path. These actions work without Nexus. If the file moved or changed, click Refresh.',
    ],
    [
      'Profiles and repacking',
      'Use the profile selector below Settings to create, rename, duplicate or remove a list. Profiles share one library. Enable mods in an editable profile. Select Repack from Launch options to apply your changes without starting the game. Launch Game uses the files currently on disk.',
    ],
    [
      'Returning to Vanilla',
      'Select Vanilla and repack. Original archives are restored from verified backups. This cannot undo changes to character progression or cloud saves. Consider testing on a spare character.',
    ],
    [
      'Compatibility',
      'You can combine Unlock Everything 3.0 with compatible gear, resource and animation ZIPs. For True Sling 2.0.5, import Main and Animations separately and keep the original filenames inside each ZIP. The manager checks embedded IDs and references to identify compatible files, even in renamed folders. If a ZIP contains competing variations, import only one version with its shared files. Shared records must have identical contents. If two mods replace the same item, disable one before repacking.',
    ],
    [
      'Backups and recovery',
      'The manager protects original archives before replacing them. Full backups also include the other top-level .forge archives. Use Verify to check a backup. If a repack is interrupted, go to Backups and restore before playing. A game update may require a new compatible mod or manager version.',
    ],
    [
      'Nexus Mods',
      'Connect in Settings to browse Breakpoint mods and bookmark them locally. Use Get files to download through Nexus. Import the file or save it in the library and click Refresh. Disconnecting hides Discover and Saved.',
    ],
  ]
  return (
    <div className="panelPage wikiPage">
      <div className="sectionHead">
        <h2>Using the manager</h2>
      </div>
      <div className="panel">
        {topics.map(([title, text], i) => (
          <details key={title} open={i === 0}>
            <summary>{title}</summary>
            <p>{text}</p>
            {!i && (
              <button className="link" onClick={() => go('settings')}>
                Open Settings <ArrowRight />
              </button>
            )}
          </details>
        ))}
      </div>
      <div className="sectionHead">
        <h2>Resources</h2>
      </div>
      <div className="actions">
        <button className="secondary" onClick={() => open('wiki')}>
          AnvilToolkit wiki <ArrowUpRight />
        </button>
        <button className="secondary" onClick={() => open('nexus')}>
          Breakpoint on Nexus Mods <ArrowUpRight />
        </button>
      </div>
    </div>
  )
}
