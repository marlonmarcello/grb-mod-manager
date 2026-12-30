import { useState, useEffect } from 'react'
import { LoaderCircle } from 'lucide-react'
import {
  Search,
  SlidersHorizontal,
  ArrowDownWideNarrow,
  LayoutGrid,
  List,
  Bookmark,
  CloudOff,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
} from 'lucide-react'
import { api, ModCard, Select, message } from './shared'
import type { Mod, Page, Sort } from '../desktop/api'
const sorts = {
  popular: 'Popular this month',
  downloads: 'Most downloaded',
  endorsements: 'Most endorsed',
  createdAt: 'Newest',
  updatedAt: 'Recently updated',
}

export function Browse({
  screen,
  saved,
  save,
  details,
  browseAll,
  top,
}: {
  screen: 'discover' | 'saved'
  saved: Mod[]
  save: (id: number) => void
  details: (mod: Mod) => void
  browseAll: () => void
  top: () => void
}) {
  const [text, type] = useState('')
  const [term, setTerm] = useState('')
  const [sort, setSort] = useState<Sort>('popular')
  const [category, setCategory] = useState('')
  const [categories, setCategories] = useState<string[]>([])
  const [list, setList] = useState(false)
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<Page>()
  const [error, setError] = useState('')
  const [retry, refresh] = useState(0)

  const searching = screen === 'discover' && Boolean(term)
  const order = sort === 'popular' && (searching || category) ? 'downloads' : sort

  const bookmarked = (id: number) => saved.some((m) => m.modId === id)
  useEffect(() => {
    if (screen !== 'discover') return
    api
      .categories()
      .then(setCategories)
      .catch(() => {})
  }, [retry, screen])
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(text.trim())
      setPage(0)
    }, 330)
    return () => clearTimeout(timer)
  }, [text])
  useEffect(() => {
    if (screen !== 'discover') return
    let stale = false
    setResult(undefined)
    setError('')
    api
      .search({ text: term, category, sort: order, page })
      .then((data) => {
        if (!stale) {
          setResult(data)
        }
      })
      .catch((e) => {
        if (!stale) {
          setError(message(e))
        }
      })
    return () => {
      stale = true
    }
  }, [screen, term, category, order, page, retry])

  const matches = (name: string) => name.toLowerCase().includes(text.trim().toLowerCase())
  const cards = screen === 'saved' ? saved.filter((m) => matches(m.name + ' ' + m.author)) : result?.nodes

  const changePage = (n: number) => {
    setPage(n)
    top()
  }
  const browse = (
    <button className="secondary" onClick={() => browseAll()}>
      Discover mods <ArrowRight />
    </button>
  )

  return (
    <>
      <div className="toolbar">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="Search mods"
            placeholder={
              screen === 'discover' ? 'Search Breakpoint by name or Nexus ID' : 'Search saved mods'
            }
            value={text}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        {screen === 'discover' && (
          <>
            <Select
              value={category}
              label="Category"
              icon={<SlidersHorizontal />}
              options={{
                '': 'All categories',
                ...Object.fromEntries(categories.map((c) => [c, c.trim()])),
              }}
              onChange={(v) => {
                setCategory(v)
                setPage(0)
              }}
            />
            <Select
              value={order}
              label="Sort by"
              icon={<ArrowDownWideNarrow />}
              options={Object.fromEntries(
                Object.entries(sorts).filter(([key]) => key !== 'popular' || !(searching || category)),
              )}
              onChange={(v) => {
                setSort(v as Sort)
                setPage(0)
              }}
            />
          </>
        )}
        {(screen === 'discover' || screen === 'saved') && (
          <div className="view">
            <button
              className={!list ? 'active' : ''}
              aria-pressed={!list}
              onClick={() => setList(false)}
              title="Grid view"
            >
              <LayoutGrid />
            </button>
            <button
              className={list ? 'active' : ''}
              aria-pressed={list}
              onClick={() => setList(true)}
              title="List view"
            >
              <List />
            </button>
          </div>
        )}
      </div>
      {(screen === 'discover' || screen === 'saved') && (
        <>
          {cards?.length ? (
            <div className={'cards' + (list ? ' list' : '')}>
              {cards.map((m) => (
                <ModCard
                  key={m.modId}
                  mod={m}
                  details={() => details(m)}
                  saved={bookmarked(m.modId)}
                  save={() => save(m.modId)}
                />
              ))}
            </div>
          ) : cards ? (
            <div className="empty">
              <Bookmark />
              <h3>{screen === 'saved' && !text ? 'Save mods for later' : 'No matching mods'}</h3>
              <p>
                {screen === 'saved' && !text
                  ? 'Use the bookmark on a mod to keep it here.'
                  : 'Try a different name or clear the filters.'}
              </p>
              {screen === 'saved' ? (
                browse
              ) : (
                <button
                  className="secondary"
                  onClick={() => {
                    type('')
                    setCategory('')
                    setPage(0)
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : error ? (
            <div className="empty">
              <CloudOff />
              <h3>Nexus Mods unavailable</h3>
              <p>{error}</p>
              <button className="secondary" onClick={() => refresh(retry + 1)}>
                <RotateCw /> Retry
              </button>
            </div>
          ) : (
            <div className="progress">
              <LoaderCircle /> Loading mods…
            </div>
          )}
          {screen === 'discover' && result && result.totalCount > 0 && (
            <div className="pagination">
              <span>
                {page * 24 + 1}–{page * 24 + result.nodes.length} of {result.totalCount.toLocaleString()} mods
              </span>
              <button className="secondary" disabled={!page} onClick={() => changePage(page - 1)}>
                <ChevronLeft /> Previous
              </button>
              <button
                className="secondary"
                disabled={result.totalCount <= (page + 1) * 24}
                onClick={() => changePage(page + 1)}
              >
                Next <ChevronRight />
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
}
