import { useState, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, relativeDay } from '../lib/display.js'
import { nameSimilarity } from '../lib/fuzzy.js'
import { t } from '../lib/i18n.js'
import { Search, X, Plus, Users } from '../components/icons.jsx'

/**
 * Customer directory.
 *
 * Search is forgiving on purpose: the owner may know the person as "Ramesh",
 * "Ramesh ji" or a half-remembered spelling, so plain substring matching is
 * backed up by the same phonetic similarity the voice parser uses.
 */
export default function CustomersScreen ({ lang, customers, onOpen, onAdd }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('owing')

  const results = useMemo(() => {
    let list = customers
    if (filter === 'owing') list = list.filter((c) => c.balancePaise > 0)
    else if (filter === 'settled') list = list.filter((c) => c.balancePaise <= 0)

    const q = query.trim()
    if (!q) return list

    const lower = q.toLowerCase()
    return list
      .map((c) => {
        const name = c.name.toLowerCase()
        let score = 0
        if (name.startsWith(lower)) score = 3
        else if (name.includes(lower)) score = 2
        else if (c.phone?.includes(q.replace(/\D/g, '')) && q.replace(/\D/g, '')) score = 2
        else {
          const sim = nameSimilarity(q, c.name)
          if (sim >= 0.55) score = sim
        }
        return { c, score }
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.c.balancePaise - a.c.balancePaise)
      .map((x) => x.c)
  }, [customers, query, filter])

  const totalOwing = customers.filter((c) => c.balancePaise > 0)
  const owedSum = totalOwing.reduce((s, c) => s + c.balancePaise, 0)

  return (
    <div className="page">
      <div className="section">
        <div>
          <h2>{t(lang, 'tabKhata')}</h2>
          <div className="section-sub">
            {totalOwing.length} logon se {formatPaise(owedSum)} baaki
          </div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={onAdd}>
          <Plus /> Grahak
        </button>
      </div>

      <div className="search">
        <Search aria-hidden="true" />
        <input
          type="search"
          value={query}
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

      <div className="segment">
        {[
          { id: 'owing', label: `Baaki (${customers.filter((c) => c.balancePaise > 0).length})` },
          { id: 'settled', label: `Saaf (${customers.filter((c) => c.balancePaise <= 0).length})` },
          { id: 'all', label: `Sab (${customers.length})` }
        ].map((f) => (
          <button
            key={f.id}
            aria-pressed={filter === f.id}
            className={filter === f.id ? 'payment' : ''}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {results.length === 0 ? (
        <div className="empty">
          <div className="empty-mark"><Users /></div>
          {query ? (
            <>
              <h3>"{query}" nahi mila</h3>
              <p>Naam ka spelling alag ho sakta hai. Ya naya grahak banaiye.</p>
            </>
          ) : customers.length === 0 ? (
            <>
              <h3>Khata abhi khali hai</h3>
              <p>Mic dabakar pehli entry boliye — grahak apne aap ban jayega.</p>
            </>
          ) : (
            <>
              <h3>Is list me koi nahi</h3>
              <p>Doosra filter dekhiye.</p>
            </>
          )}
        </div>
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
                  {c.balancePaise > 0 && c.daysOverdue >= 14 && (
                    <span className="pill late">{c.daysOverdue}d</span>
                  )}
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
