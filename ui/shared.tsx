import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDownToLine, ArrowUpRight, Bookmark, ChevronDown, Package, ThumbsUp, X } from 'lucide-react'
import type { Bridge, Mod } from '../desktop/api'

declare global {
  interface Window {
    grb: Bridge
  }
}
export const api = window.grb
export const message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '.+?': (?:Error: )?/,
    '',
  )
export const count = (n: number) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
export const bytes = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + ' GiB'
    : n < 1024 * 1024
      ? Math.ceil(n / 1024) + ' KB'
      : (n / 1024 / 1024).toFixed(1) + ' MB'

export function Select({
  value,
  options,
  onChange,
  icon,
  label,
}: {
  value: string
  options: Record<string, string>
  onChange: (v: string) => void
  icon?: ReactNode
  label: string
}) {
  return (
    <label className="select">
      {icon}
      <span>{options[value]}</span>
      <ChevronDown size={15} />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Cover({ mod, full = false }: { mod?: Mod; full?: boolean }) {
  const [failed, fail] = useState(0)
  const large = mod?.pictureUrl
  const url = full || failed ? large : mod?.thumbnailLargeUrl || large
  if (!url || failed >= 2)
    return (
      <div className="fallback">
        <Package size={32} />
      </div>
    )
  return (
    <img
      className="cover"
      src={url}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => fail(url === large ? 2 : 1)}
    />
  )
}

export function Stats({ mod }: { mod: Mod }) {
  return (
    <div className="stats">
      <span title={mod.downloads.toLocaleString() + ' downloads'}>
        <ArrowDownToLine />
        {count(mod.downloads)}
      </span>
      <span title={mod.endorsements.toLocaleString() + ' endorsements'}>
        <ThumbsUp />
        {count(mod.endorsements)}
      </span>
    </div>
  )
}

export function Save({ saved, onClick }: { saved: boolean; onClick: () => void }) {
  return (
    <button
      className={'save icon' + (saved ? ' selected' : '')}
      title={saved ? 'Remove from saved' : 'Save mod'}
      aria-pressed={saved}
      onClick={onClick}
    >
      <Bookmark fill={saved ? 'currentColor' : 'none'} size={17} />
    </button>
  )
}

export function ModCard({
  mod,
  saved,
  details,
  save,
}: {
  mod: Mod
  saved: boolean
  details: () => void
  save: () => void
}) {
  return (
    <article className="card">
      <div className="picture">
        <Cover mod={mod} />
      </div>
      <div className="cardText">
        <h3 title={mod.name}>
          <button onClick={details}>{mod.name}</button>
        </h3>
        <p title={mod.author}>
          by <span>{mod.author || 'Unknown author'}</span>
        </p>
      </div>
      <div className="cardFoot">
        <Stats mod={mod} />
        <span className="version" title="Nexus version">
          v{mod.version}
        </span>
      </div>
      <Save saved={saved} onClick={save} />
    </article>
  )
}

export function Modal({
  title,
  close,
  children,
  busy,
}: {
  title: string
  close: () => void
  children: ReactNode
  busy: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modalInner">
        <div className="dialogTitle">
          <h2>{title}</h2>
          <button className="icon" title="Close" disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Description({ mod, localVersion }: { mod: Mod; localVersion?: string }) {
  const [instructions, set] = useState('')
  useEffect(() => {
    let ignore = false
    api
      .description(mod.modId)
      .then((text) => {
        if (!ignore) set(text || 'See the Nexus page for installation instructions.')
      })
      .catch(() => {
        if (!ignore) set('Open the Nexus page to read the author’s instructions.')
      })
    return () => {
      ignore = true
    }
  }, [mod.modId])
  return (
    <>
      <div className="detailHead">
        <div className="detailPicture">
          <Cover mod={mod} full />
        </div>
        <div>
          <h3>{mod.author}</h3>
          <p>
            {mod.modCategory?.name} ·{' '}
            {localVersion !== undefined
              ? localVersion
                ? 'Library version ' + localVersion
                : 'In library'
              : 'v' + mod.version}
          </p>
          <p>Updated {new Date(mod.updatedAt).toLocaleDateString()}</p>
          <Stats mod={mod} />
        </div>
      </div>
      <div className="bodyText">{mod.summary}</div>
      <details className="instructions">
        <summary>Author’s description and instructions</summary>
        <div className="bodyText">{instructions || 'Loading…'}</div>
      </details>
      {localVersion === undefined && (
        <p>
          Check requirements on Nexus before downloading. Import the matching files after the download
          finishes.
        </p>
      )}
    </>
  )
}
