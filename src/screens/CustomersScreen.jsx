import { useState, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, relativeDay } from '../lib/display.js'
import { nameSimilarity } from '../lib/fuzzy.js'
import { t } from '../lib/i18n.js'
import { EmptyState } from '../components/ui.jsx'
import { Search, X, Plus, Users, Sort } from '../components/icons.jsx'

const FILTERS = [
  { id: 'owing', label: 'Baaki' },
  { id: 'settled', label: 'Saaf' },
  { id: 'all', label: 'Sab' }
]

const SORTS = [
  { id: 'balance', label: 'Sabse zyada baaki' },
  { id: 'oldest', label: 'Sabse purana udhaar' },
  { id: 'recent', label: 'Haal ki entry' },
  { id: 'name', label: 'Naam se' }
]

/**
 * Customer directory.
 *
 * Search is forgiving on purpose: the owner may know the person as "Ramesh",
 * "Ramesh ji" or a half-remembered spelling, so substring matching is backed
 * by the same phonetic similarity the voice parser uses.
 */
export default function CustomersScreen ({ lang, customers, onOpen, onAdd }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('owing')
  const [sort, setSort] = useState('balance')
  const [sortOpen, setSortOpen] = useState(false)

  const counts = useMemo(() => ({
    owing: customers.filter((c) => c.balancePaise > 0).length,
    settled: customers.filter((c) => c.balancePaise <= 0).length,
    all: customers.length
  }), [customers])

  const results = useMemo(() => {
    let list = customers
    if (filter === 'owing') list = list.filter((c) => c.balancePaise > 0)
    else if (filter === 'settled') list = list.filter((c) => c.balancePaise <= 0)

    const q = query.trim()
    if (q) {
      const lower = q.toLowerCase()
      const digits = q.replace(/\D/g, '')
      list = list
        .map((c) => {
          const name = c.name.toLowerCase()
          let score = 0
          if (name.startsWith(lower)) score = 3
          else if (name.includes(lower)) score = 2
          else if (digits && c.phone?.includes(digits)) score = 2
          else {
            const sim = nameSimilarity(q, c.name)
            if (sim >= 0.55) score = sim
          }
          return { c, score }
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.c)
      return list
    }

    const sorted = [...list]
    if (sort === 'balance') sorted.sort((a, b) => b.balancePaise - a.balancePaise)
    else if (sort === 'oldest') sorted.sort((a, b) => b.daysOverdue - a.daysOverdue)
    else if (sort === 'recent') sorted.sort((a, b) => b.lastActivity - a.lastActivity)
    else sorted.sort((a, b) => a.name.localeCompare(b.name))
    return sorted
  }, [customers, query, filter, sort])

  const owedSum = customers
    .filter((c) => c.balancePaise > 0)
    .reduce((s, c) => s + c.balancePaise, 0)

  return (
    <div className="page">
      <div className="section">
        <div>
          <div className="section-eyebrow">Khata</div>
          <h2>{counts.owing} se {formatPaise(owedSum)} baaki</h2>
          <div className="section-sub">{customers.length} grahak khate me</div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={onAdd}>
          <Plus /> Grahak
        </button>
      </div>

      <div className="search">
        <Search aria-hidden="true" />
        <input
          type="search" value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Naam ya number dhoondhiye"
          aria-label="Search customers"
        />
        {query && (
          <button className="clear" onClick={() => setQuery('')} aria-label="Clear search">
            <X style={{ width: 17, height: 17 }} />
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div className="segment" style={{ flex: 1 }}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span style={{ opacity: .6 }}>{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <button
          className="icon-btn"
          onClick={() => setSortOpen((v) => !v)}
          aria-label="Sort"
          aria-expanded={sortOpen}
          style={{ border: '1.5px solid var(--line)', background: 'var(--surface)', width: 46, height: 46 }}
        >
          <Sort />
        </button>
      </div>

      {sortOpen && !query && (
        <div className="card card-tight" style={{ padding: 6 }}>
          {SORTS.map((s) => (
            <button
              key={s.id}
              className="setting-row"
              style={{ minHeight: 44, padding: '10px 12px', borderRadius: 10 }}
              onClick={() => { setSort(s.id); setSortOpen(false) }}
            >
              <span className="setting-body">
                <span className="setting-title" style={{ fontSize: 14 }}>{s.label}</span>
              </span>
              {sort === s.id && <span style={{ color: 'var(--emerald-600)', fontWeight: 800 }}>✓</span>}
            </button>
          ))}
        </div>
      )}

      {results.length === 0 ? (
        query ? (
          <EmptyState
            icon={Search}
            title={`"${query}" nahi mila`}
            body="Spelling alag ho sakti hai, ya yeh grahak abhi khate me nahi hai."
            action={<button className="btn btn-primary" onClick={onAdd}><Plus /> Naya grahak banaiye</button>}
          />
        ) : customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title="Khata abhi khali hai"
            body="Mic dabakar pehli entry boliye — grahak apne aap ban jayega. Ya yahan se khud jodiye."
            action={<button className="btn btn-primary" onClick={onAdd}><Plus /> Grahak jodiye</button>}
          />
        ) : (
          <EmptyState
            icon={Users}
            title={filter === 'owing' ? 'Kisi ka udhaar baaki nahi' : 'Is list me koi nahi'}
            body={filter === 'owing' ? 'Khata poora saaf hai.' : 'Doosra filter dekhiye.'}
          />
        )
      ) : (
        <div className="rows">
          {results.map((c) => (
            <button key={c.id} className="row" onClick={() => onOpen(c.id)}>
              <span className="avatar" style={{ background: avatarColor(c.name) }} aria-hidden="true">
                {initials(c.name)}
              </span>
              <span className="row-body">
                <span className="row-title" style={{ display: 'block' }}>
                  {c.name}
                  {c.balancePaise > 0 && c.daysOverdue >= 30 && <span className="pill late">{c.daysOverdue}d</span>}
                  {c.balancePaise > 0 && c.daysOverdue >= 14 && c.daysOverdue < 30 && <span className="pill aging">{c.daysOverdue}d</span>}
                </span>
                <span className="row-sub" style={{ display: 'block' }}>
                  {c.transactionCount
                    ? `${relativeDay(c.lastActivity, lang)} · ${c.transactionCount} entries`
                    : 'Koi entry nahi'}
                </span>
              </span>
              <span className="row-end">
                <span className={`row-amt num ${c.balancePaise > 0 ? 'owed' : 'paid'}`}>
                  {c.balancePaise > 0 ? formatPaise(c.balancePaise) : '✓'}
                </span>
                <span className="row-tag" style={{ display: 'block' }}>
                  {c.balancePaise > 0 ? t(lang, 'owes') : t(lang, 'settled')}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
