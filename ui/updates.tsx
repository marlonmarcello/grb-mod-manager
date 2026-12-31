import { ArrowUpRight, CircleCheck, Download, RefreshCw, RotateCw } from 'lucide-react'
import type { UpdateState } from '../desktop/api'
import type { View } from './model'
import { bytes } from './shared'

type Props = { state: UpdateState; send: View['updateApp'] }
export function UpdatePanel({ state, review }: { state: UpdateState; review: () => void }) {
  const release = state.release!
  const pending = state.status === 'downloading'
  const ready = state.status === 'ready'
  return (
    <section className="panel configRow updatePanel">
      <div className="well good">{ready ? <CircleCheck /> : <Download />}</div>
      <div className="flex">
        <h3>
          {ready ? 'Ready to install' : 'Update available'}
          {release.preview && <span className="tag">Preview</span>}
        </h3>
        <p>
          GRB Mod Manager {release.version} ·{' '}
          {pending ? 'Downloading ' + state.percent + '%' : 'Current version ' + state.version}
        </p>
      </div>
      <button className="primary" disabled={state.status === 'checking'} onClick={review}>
        {pending ? 'View progress' : ready ? 'Review update' : 'Update'}
      </button>
    </section>
  )
}

export function UpdatePreferences({ state, send }: Props) {
  const busy = ['checking', 'downloading', 'installing'].includes(state.status)
  return (
    <>
      <div className="sectionHead">
        <h2>App updates</h2>
      </div>
      <div className="panel">
        <section className="configRow">
          <div className="well">
            <RefreshCw />
          </div>
          <div className="flex">
            <h3>
              Version {state.version}{' '}
              <span className="tag">
                {!state.enabled ? 'Development' : state.installed ? 'Installed' : 'Portable'}
              </span>
            </h3>
            <p aria-live="polite">
              {!state.enabled
                ? 'Updates are disabled during development.'
                : state.error ||
                  (state.status === 'checking'
                    ? 'Checking GitHub…'
                    : state.release
                      ? 'See the update at the top of Settings.'
                      : state.status === 'current'
                        ? 'You’re up to date.'
                        : 'Check GitHub for new versions.')}
            </p>
          </div>
          {state.enabled && (
            <button
              className="secondary"
              onClick={() => send('check')}
              disabled={busy || state.status === 'ready'}
            >
              Check for updates
            </button>
          )}
        </section>
        {state.enabled && (
          <section className="configRow updateChoices">
            <label>
              <input
                type="checkbox"
                checked={state.automatic}
                disabled={busy}
                onChange={(e) => send('automatic', e.target.checked)}
              />
              Check on startup
            </label>
            <label>
              <input
                type="checkbox"
                checked={state.previews}
                disabled={busy}
                onChange={(e) => send('previews', e.target.checked)}
              />
              Include preview releases
            </label>
          </section>
        )}
      </div>
    </>
  )
}

// Keep Changesets references as text. Only the GitHub release button opens a URL.
function noteText(line: string) {
  return line.replace(
    /\[(#\d+|`[0-9a-f]{7,40}`)\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues|commit)\/[0-9a-f]+\)/gi,
    (_, label: string) => label.replaceAll('`', ''),
  )
}

function Changelog({ notes }: { notes: string }) {
  return (
    <div className="bodyText">
      {(notes || 'No release notes were provided.').split(/\r?\n/).map((raw, index) => {
        const line = noteText(raw.trim())
        const heading = /^#{1,6}\s+(.+)$/.exec(line)
        if (heading) return <strong key={index}>{heading[1]}</strong>
        const bullet = /^[-*]\s+(?:[0-9a-f]{7,40}: )?(.+)$/.exec(line)
        return bullet ? (
          <div className="changeLine" key={index}>
            {bullet[1]}
          </div>
        ) : (
          line && <div key={index}>{line}</div>
        )
      })}
    </div>
  )
}
export function UpdateDialog({ state, send, close }: Props & { close: () => void }) {
  const { release, status, installed } = state
  if (!release) return null
  const date = new Date(release.date)
  const ready = status === 'ready'
  const downloading = status === 'downloading'
  const installing = status === 'installing'
  return (
    <>
      <div className="updateVersion">
        <b>v{state.version}</b>
        <span>→</span>
        <b className="green">v{release.version}</b>
        {release.preview && <span className="tag">Preview</span>}
      </div>
      <p>
        {Number.isFinite(date.getTime()) && date.toLocaleDateString() + ' · '}
        {installed ? 'Windows x64 installer' : 'Windows x64 portable ZIP'} · {bytes(release.bytes)}
      </p>
      <details className="instructions changelog">
        <summary>Changelog</summary>
        <Changelog notes={release.notes} />
      </details>
      <div aria-live="polite">
        {downloading && <progress max={100} value={state.percent} aria-label="Update progress" />}
        <p>
          {!installed
            ? 'Download the ZIP, close the manager and extract the new version to a fresh folder. Your existing library and settings are shared.'
            : !release.attested
              ? 'The build verification file is missing. Automatic installation is unavailable.'
              : ready
                ? 'Installer verified. Close Breakpoint and AnvilToolkit before restarting the manager.'
                : downloading
                  ? 'Downloading and verifying the installer. You can close this dialog.'
                  : installing
                    ? 'Starting the verified installer…'
                    : 'The manager will verify the installer before offering to restart. Your profiles, mods and backups will stay in place.'}
        </p>
        {state.error && (
          <div role="alert" className="note">
            {state.error}
          </div>
        )}
      </div>
      <div className="dialogFoot">
        <button className="link" disabled={downloading || installing} onClick={() => send('release')}>
          GitHub release <ArrowUpRight />
        </button>
        <span className="flex" />
        <button className="secondary" onClick={close}>
          {downloading ? 'Close' : 'Later'}
        </button>
        {!installed ? (
          <button className="primary" onClick={() => send('portable')}>
            Download ZIP <ArrowUpRight />
          </button>
        ) : (
          release.attested && (
            <button
              className="primary"
              disabled={downloading || installing}
              onClick={() => send(ready ? 'install' : 'download')}
            >
              {ready ? <RotateCw /> : <Download />}
              {ready
                ? 'Restart and install'
                : downloading
                  ? state.percent + '%'
                  : installing
                    ? 'Installing…'
                    : 'Download update'}
            </button>
          )
        )}
      </div>
    </>
  )
}
