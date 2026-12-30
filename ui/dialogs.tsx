import { useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Copy,
  FileArchive,
  FolderOpen,
  LockKeyhole,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { UpdateDialog } from './updates'
import { bytes, Description, Modal, Save } from './shared'
import { descriptionOfApplied, mods, type Popup, type View } from './model'
export function Dialogs({
  data,
  current,
  updates,
  updateApp,
  act,
  archive,
  open,
  show,
  popup: p,
  busy,
  toast,
  working,
  save,
}: View & {
  popup: Popup
  toast: ReactNode
  working: ReactNode
  save: (id: number) => void
}) {
  const [keepCopy, setKeepCopy] = useState(false)
  const [text, type] = useState(
    p.type === 'edit' && p.profile ? (p.duplicate ? 'Copy of ' : '') + p.profile.name : '',
  )
  const close = () => show()
  const frame = (title: string, body: ReactNode) => (
    <Modal title={title} close={close} busy={busy}>
      <fieldset disabled={busy}>{body}</fieldset>
      {busy && working}
      {toast}
    </Modal>
  )
  const foot = (label: string, fn: () => void, danger = false, disabled = false) => (
    <div className="dialogFoot">
      <button className="secondary" onClick={close}>
        Cancel
      </button>
      <button disabled={disabled} className={danger ? 'danger' : 'primary'} onClick={fn}>
        {label}
      </button>
    </div>
  )
  const note = (msg: string) => (
    <div className="note">
      <TriangleAlert />
      <span>{msg}</span>
    </div>
  )
  const date = (value: string) => (value ? new Date(value).toLocaleString() : 'unknown date')
  const saveWarning =
    'Close Breakpoint and AnvilToolkit before continuing. Restoring game archives cannot undo character or save changes.'
  switch (p.type) {
    case 'updates':
      return frame(
        'Update GRB Mod Manager',
        updates?.release ? (
          <UpdateDialog state={updates} send={updateApp} close={close} />
        ) : (
          <p>No update is available.</p>
        ),
      )
    case 'profiles':
      return frame(
        'Manage profiles',
        <>
          <p>Profiles share your mod library. Switching profiles leaves game files untouched.</p>
          {data.profiles.map((entry) => (
            <div className="profileLine" key={entry.id}>
              <div className="flex">
                <h3>
                  {entry.name}
                  {data.current === entry.id && <span className="tag">Selected</span>}
                </h3>
                <p>{mods(entry.enabled.length)} enabled</p>
              </div>
              <button
                className="icon"
                title={'Duplicate ' + entry.name}
                onClick={() => show({ type: 'edit', profile: entry, duplicate: true })}
              >
                <Copy />
              </button>
              {entry.id === 'vanilla' ? (
                <span className="protected">
                  <LockKeyhole /> Protected
                </span>
              ) : (
                <>
                  <button
                    className="icon"
                    title={'Rename ' + entry.name}
                    onClick={() => show({ type: 'edit', profile: entry })}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon"
                    title={'Delete ' + entry.name}
                    onClick={() => show({ type: 'deleteProfile', profile: entry })}
                  >
                    <Trash2 />
                  </button>
                </>
              )}
            </div>
          ))}
          <div className="dialogFoot">
            <button className="primary" onClick={() => show({ type: 'edit' })}>
              <Plus /> New profile
            </button>
          </div>
        </>,
      )
    case 'edit': {
      const label = p.duplicate ? 'Duplicate profile' : p.profile ? 'Rename profile' : 'New profile'
      const submit = () =>
        act({
          kind: 'profile',
          name: text,
          id: p.duplicate ? undefined : p.profile?.id,
          duplicate: p.duplicate ? p.profile?.id : undefined,
        })
      return frame(
        label,
        <>
          <label className="field">
            Profile name
            <input
              autoFocus
              maxLength={48}
              value={text}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && text.trim()) submit()
              }}
            />
          </label>
          <p>
            {p.duplicate
              ? 'The enabled list will be copied into the new profile.'
              : p.profile
                ? 'Choose a unique name.'
                : 'Start with an empty selection. All library mods remain available.'}
          </p>
          {foot(p.profile && !p.duplicate ? 'Save name' : 'Create profile', submit, false, !text.trim())}
        </>,
      )
    }
    case 'deleteProfile':
      return frame(
        'Delete profile?',
        <>
          <p>
            Remove “{p.profile.name}” and its enabled list? Your archives and the applied configuration will
            stay in place.
          </p>
          {foot('Delete profile', () => act({ kind: 'deleteProfile', id: p.profile.id }), true)}
        </>,
      )
    case 'import':
      return frame(
        'Import mods',
        <>
          {p.files && (
            <div className="dropFiles">
              <h3>
                {p.files.length} {p.files.length === 1 ? 'archive' : 'archives'} selected
              </h3>
              <ul>
                {p.files.map((file, i) => (
                  <li key={i}>{file.name}</li>
                ))}
              </ul>
            </div>
          )}
          <p>Selected archives will be {keepCopy ? 'copied' : 'moved'} to your mod library.</p>
          <div className="paths">{data.paths.mods}</div>
          <label className="keepCopy">
            <input
              type="checkbox"
              checked={keepCopy}
              onChange={(event) => setKeepCopy(event.target.checked)}
            />{' '}
            Keep a copy in the original location
          </label>
          <div className="dialogFoot">
            <button className="subtle" onClick={() => open('mods')}>
              <FolderOpen /> Open folder
            </button>
            <span className="flex" />
            <button className="secondary" onClick={close}>
              Cancel
            </button>
            <button className="primary" onClick={() => act({ kind: 'import', keepCopy, files: p.files })}>
              {p.files ? (keepCopy ? 'Copy to library' : 'Move to library') : 'Choose archives'}
            </button>
          </div>
        </>,
      )
    case 'remove':
      return frame(
        'Remove archive?',
        <>
          <p>Move {p.archive.filename} to the Recycle Bin?</p>
          {foot('Remove archive', () => act({ kind: 'remove', id: p.archive.id }), true)}
        </>,
      )
    case 'nexus':
      return frame(
        data.hasKey ? 'Replace Nexus API key' : 'Connect Nexus Mods',
        <>
          <p>Your key is encrypted for your Windows account. You can remove it here at any time.</p>
          <label className="field">
            Personal API key
            <input
              autoFocus
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
              value={text}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          <div className="actions">
            <button className="link" onClick={() => open('apiKey')}>
              Get API key <ArrowUpRight />
            </button>
            <button className="subtle" onClick={() => act({ kind: 'importKey' })}>
              <FolderOpen /> Import from .env file
            </button>
          </div>
          <p>
            Connecting also checks library archive fingerprints against Nexus Mods. The files stay on your
            device.
          </p>
          {foot(
            'Validate & save',
            () => {
              act({ kind: 'saveKey', key: text })
              type('')
            },
            false,
            !text.trim(),
          )}
        </>,
      )
    case 'forget':
      return frame(
        'Remove API key?',
        <>
          <p>
            Remove the encrypted key from this manager and hide Discover and Saved. Your local library and
            bookmarks will stay in place. Any original .env file is untouched.
          </p>
          {foot('Remove key', () => act({ kind: 'forgetKey' }), true)}
        </>,
      )
    case 'full':
      return frame(
        'Create full archive backup?',
        <>
          <p>
            Copy and verify all {data.fullCount} top-level .forge archives, using the originals for files
            modified by this manager.
          </p>
          <div className="paths">{data.paths.backups}</div>
          {note(
            'This optional backup needs approximately ' +
              bytes(data.fullBytes) +
              ' of free space. Automatic backups only cover archives affected by your mods.',
          )}
          <p>Keep the game and AnvilToolkit closed until the copy finishes.</p>
          {foot('Create full backup', () => act({ kind: 'full' }, 'Full backup verified'))}
        </>,
      )
    case 'deleteBackup':
      return frame(
        'Delete full backup?',
        <>
          <p>
            Permanently delete the {bytes(p.backup.size)} full backup from {date(p.backup.date)}? Automatic
            backups stay protected.
          </p>
          {foot(
            'Delete backup',
            () => act({ kind: 'deleteBackup', id: p.backup.id }, 'Backup deleted'),
            true,
          )}
        </>,
      )
    case 'restore': {
      const changed = data.review?.id === p.backup.id ? data.review.files : []
      return frame(
        'Review full restore',
        <>
          <p>
            {changed.length
              ? 'The following game files differ from the backup made on ' +
                date(p.backup.date) +
                '. This will overwrite their current contents.'
              : 'All game archives already match this backup.'}
          </p>
          {!!changed.length && (
            <div className="paths">
              {changed.map((name) => (
                <div key={name}>{name}</div>
              ))}
            </div>
          )}
          {note(saveWarning)}
          {foot(
            changed.length ? 'Restore listed files' : 'Finish verification',
            () => act({ kind: 'restore', id: p.backup.id }, 'Full restore verified'),
            !!changed.length,
          )}
        </>,
      )
    }
    case 'auto':
      return frame(
        'Restore original archives?',
        <>
          <p>
            The manager will restore the files below from your automatic backup. Your selected profile will
            stay unchanged.
          </p>
          {note(saveWarning)}
          <div className="paths">
            {data.activeFiles.map((n) => (
              <div key={n}>{n}</div>
            ))}
          </div>
          {foot('Restore originals', () =>
            act({ kind: 'restore', id: 'auto' }, 'Original archives verified'),
          )}
        </>,
      )
    case 'launch':
      return frame(
        'Launch without repacking?',
        <>
          <p>
            You selected <b>{current.name}</b>. The game still has <b>{descriptionOfApplied(data)}</b>{' '}
            applied.
          </p>
          {note('Launching now skips the changes you selected. They will remain pending until you repack.')}
          <div className="dialogFoot">
            <button className="secondary" onClick={close}>
              Cancel
            </button>
            <button className="secondary" onClick={() => act({ kind: 'launch', confirmed: true })}>
              Launch anyway
            </button>
            <button
              className="primary"
              disabled={!!data.repackProblem || (!!current.enabled.length && !data.toolkit)}
              onClick={() => show({ type: 'repack', launch: true })}
            >
              Repack &amp; Launch
            </button>
          </div>
        </>,
      )
    case 'repack': {
      const clean = !current.enabled.length
      return frame(
        'Review repack',
        <>
          <div className="reviewProfile">
            <h3>Profile: {current.name}</h3>
            <span>Enabled mods: {current.enabled.length}</span>
          </div>
          <p>
            {clean
              ? 'The manager will restore and verify the original game files.'
              : 'The manager will automatically back up the original files, apply your mods and verify the updated archives.'}{' '}
            {p.launch
              ? 'Breakpoint will launch after verification succeeds.'
              : 'Breakpoint will stay closed.'}
          </p>
          <div className="note repackNote">
            <TriangleAlert />
            <div>
              <b>Before continuing</b>
              <ul>
                <li>Close Breakpoint and AnvilToolkit.</li>
                {!clean && (
                  <li>
                    Allow {data.space.work} GiB for preparation, {data.space.game} GiB on the game drive and{' '}
                    {data.space.backup} GiB for backups.
                  </li>
                )}
                <li>Restoring game files cannot undo character or save changes.</li>
              </ul>
            </div>
          </div>
          <section className="reviewFiles">
            <h3 id="fileListTitle">
              Game files to {clean ? 'restore' : 'update'} ({data.repackFiles.length})
            </h3>
            <ul className="paths" tabIndex={0} aria-labelledby="fileListTitle">
              {data.repackFiles.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </section>
          {foot(p.launch ? 'Repack & Launch' : 'Repack', () =>
            act(
              { kind: 'repack', launch: p.launch },
              clean ? 'Original archives verified' : 'Repack verified',
            ),
          )}
        </>,
      )
    }
    case 'details': {
      const { mod, archive: local } = p
      const page = mod || local?.mod
      const status = local?.missing
        ? 'Missing archive'
        : local?.supported
          ? 'Supported for repacking'
          : local?.variations
            ? 'Choose one variation'
            : 'Unsupported for repacking'
      return frame(
        local?.name ?? mod!.name,
        <>
          {local && (
            <section className="archiveDetails">
              <div className="archiveInfo">
                <strong className={local.supported ? 'green' : 'amber'}>{status}</strong>
                {!local.missing && (
                  <span>
                    {local.version && 'v' + local.version + ' · '}
                    {bytes(local.size)}
                  </span>
                )}
              </div>
              {local.missing ? (
                <p>Return the archive to the mod library and click Refresh.</p>
              ) : (
                <>
                  {local.variations ? (
                    <div className="archiveReason">
                      Two files change the same target. Import one variation with any shared files.
                      {local.variations.map((file, i) => (
                        <div key={i}>{file}</div>
                      ))}
                    </div>
                  ) : (
                    !local.supported && (
                      <div className="archiveReason">
                        {local.problem || 'The manager could not verify the contents of this archive.'}
                      </div>
                    )
                  )}
                  <div className="archivePath">
                    {data.paths.mods.replace(/[\\/]$/, '')}
                    {'\\'}
                    <b>{local.filename}</b>
                  </div>
                  <div className="archiveActions">
                    <button className="primary" onClick={() => archive('open', local.id)}>
                      <FileArchive />
                      Open archive
                    </button>
                    <button className="secondary" onClick={() => archive('show', local.id)}>
                      <FolderOpen />
                      Show in Explorer
                    </button>
                    <button className="subtle" onClick={() => archive('copy', local.id)}>
                      <Copy />
                      Copy path
                    </button>
                  </div>
                </>
              )}
            </section>
          )}
          {mod && <Description mod={mod} localVersion={local?.version} />}
          {page && (
            <div className="dialogFoot">
              {mod && (
                <Save saved={data.saved.some((m) => m.modId === mod.modId)} onClick={() => save(mod.modId)} />
              )}
              <button className="subtle" onClick={() => open('mod', page.modId)}>
                Nexus page <ArrowUpRight />
              </button>
              <span className="flex" />
              {local ? (
                mod &&
                local.updateVersion && (
                  <button className="primary" onClick={() => open('files', mod.modId)}>
                    Get update {local.updateVersion} <ArrowUpRight />
                  </button>
                )
              ) : (
                <>
                  <button
                    className="secondary"
                    disabled={!data.toolkit}
                    title={data.toolkit ? undefined : 'Set up AnvilToolkit in Settings first'}
                    onClick={() => show({ type: 'import' })}
                  >
                    Import mods
                  </button>
                  <button className="primary" onClick={() => open('files', page.modId)}>
                    Get files <ArrowUpRight />
                  </button>
                </>
              )}
            </div>
          )}
        </>,
      )
    }
  }
}
