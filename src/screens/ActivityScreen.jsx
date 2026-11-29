import { useState, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { groupByDay, clockTime, weekdayShort, initials, avatarColor } from '../lib/display.js'
import { Search, X, ArrowUp, ArrowDown, FileText } from '../components/icons.jsx'

/**
 * History and analytics in one place.
 *
 * Every figure here is computed from stored transactions at render time.
 * Nothing is cached, nothing is hardcoded — if a number looks wrong, the
 * rows underneath it will say why.
 */
export default function ActivityScreen ({ lang, ledger, customers, onOpenCustomer }) {
  const [tab, setTab] = useState('history')
  const [query, setQuery] = useState('')

  const nameById = useMemo(
    () => new Map(customers.map((c) => [c.id, c.name])),
    [customers]
  )

  const transactions = useMemo(() => {
    const all = [...ledger.transactions].sort((a, b) => b.at - a.at)
    const q = query.trim().toLowerCase()
    if (!q) return all
    const digits = q.replace(/[^\d.]/g, '')
    return all.filter((t) => {
      const name = (nameById.get(t.customerId) || '').toLowerCase()
      if (name.includes(q)) return true
      if (t.note?.toLowerCase().includes(q)) return true
      if (t.transcript?.toLowerCase().includes(q)) return true
      if (digits && String(Math.round(t.amountPaise / 100)).includes(digits)) return true
      return false
    })
  }, [ledger.version, query, nameById])

  const groups = useMemo(() => groupByDay(transactions, lang), [transactions, lang])

  return (
    <div className="page">
      <div className="section">
        <div>
          <h2>Hisaab</h2>
          <div className="section-sub">{ledger.transactions.length} entries total</div>
        </div>
      </div>

      <div className="segment">
        <button aria-pressed={tab === 'history'} className={tab === 'history' ? 'payment' : ''} onClick={() => setTab('history')}>
          History
        </button>
        <button aria-pressed={tab === 'analytics'} className={tab === 'analytics' ? 'payment' : ''} onClick={() => setTab('analytics')}>
          Analytics
        </button>
      </div>

      {tab === 'history' ? (
        <>
          <div className="search">
            <Search aria-hidden="true" />
            <input
              type="search" value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Naam, amount ya note dhoondhiye"
              aria-label="Search transactions"
            />
            {query && (
              <button className="clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X style={{ width: 17, height: 17 }} />
              </button>
            )}
          </div>

          {groups.length === 0 ? (
            <div className="empty">
              <div className="empty-mark"><FileText /></div>
              <h3>{query ? 'Kuch nahi mila' : 'Abhi koi entry nahi'}</h3>
              <p>{query ? 'Doosre shabd se dhoondhiye.' : 'Mic dabakar pehli entry boliye.'}</p>
            </div>
          ) : (
            groups.map((g) => (
              <div key={g.dayStart}>
                <div className="list-group-label">{g.label} · {dayTotals(g.items)}</div>
                <div className="card card-pad" style={{ paddingTop: 4, paddingBottom: 4 }}>
                  {g.items.map((txn) => (
                    <button
                      key={txn.id}
                      className={`txn${txn.reversedBy ? ' reversed' : ''}`}
                      style={{ width: '100%', textAlign: 'left' }}
                      onClick={() => onOpenCustomer(txn.customerId)}
                    >
                      <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                        {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                      </span>
                      <span className="txn-body">
                        <span className="txn-title" style={{ display: 'block' }}>
                          {nameById.get(txn.customerId) || 'Unknown'}
                          {txn.source === 'demo' && <span className="pill demo">demo</span>}
                        </span>
                        <span className="txn-meta" style={{ display: 'block' }}>
                          {clockTime(txn.at)}
                          {txn.source === 'voice' && ' · 🎙'}
                          {txn.reversalOf && ' · wapas liya'}
                          {txn.reversedBy && ' · badla gaya'}
                          {txn.note ? ` · ${txn.note}` : ''}
                        </span>
                      </span>
                      <span className={`txn-amt num ${txn.type === 'credit' ? 'owed' : 'paid'}`}>
                        {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </>
      ) : (
        <Analytics ledger={ledger} onOpenCustomer={onOpenCustomer} />
      )}
    </div>
  )
}

function dayTotals (items) {
  const given = items.filter((t) => t.type === 'credit').reduce((s, t) => s + t.amountPaise, 0)
  const got = items.filter((t) => t.type === 'payment').reduce((s, t) => s + t.amountPaise, 0)
  const parts = []
  if (given) parts.push(`${formatPaise(given)} udhaar`)
  if (got) parts.push(`${formatPaise(got)} jama`)
  return parts.join(' · ') || '—'
}

function Analytics ({ ledger, onOpenCustomer }) {
  const series = useMemo(() => ledger.dailySeries(14), [ledger.version])
  const ageing = useMemo(() => ledger.ageingBuckets(), [ledger.version])
  const stats = useMemo(() => ledger.collectionStats(30), [ledger.version])
  const withBalances = useMemo(() => ledger.withBalances(), [ledger.version])

  const peak = Math.max(1, ...series.map((d) => Math.max(d.givenPaise, d.collectedPaise)))
  const agedTotal = ageing.reduce((s, b) => s + b.paise, 0)
  const topDebtors = withBalances.filter((c) => c.balancePaise > 0).slice(0, 5)

  if (ledger.transactions.length === 0) {
    return (
      <div className="empty">
        <div className="empty-mark"><FileText /></div>
        <h3>Abhi dikhane ko kuch nahi</h3>
        <p>Kuch entries ke baad yahan aapke khate ka poora hisaab dikhega.</p>
      </div>
    )
  }

  return (
    <>
      <div className="stats">
        <div className="stat">
          <span className="stat-label">30 din me udhaar</span>
          <span className="stat-value num owed">{formatPaise(stats.givenPaise)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">30 din me vasooli</span>
          <span className="stat-value num paid">{formatPaise(stats.collectedPaise)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Vasooli dar</span>
          <span className="stat-value num">
            {stats.rate === null ? '—' : `${Math.round(stats.rate * 100)}%`}
          </span>
          <span className="stat-note">
            {stats.rate === null ? 'Koi udhaar nahi diya' : 'diye gaye udhaar ka hissa'}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">Active grahak</span>
          <span className="stat-value num">{stats.activeCustomers}</span>
          <span className="stat-note">30 din me</span>
        </div>
      </div>

      {/* 14-day bars */}
      <div className="card card-pad">
        <div className="section" style={{ padding: 0, marginBottom: 4 }}>
          <h2 style={{ fontSize: 15 }}>Pichhle 14 din</h2>
        </div>
        <div className="bars">
          {series.map((d) => (
            <div className="bar-col" key={d.dayStart} title={`${formatPaise(d.givenPaise)} udhaar, ${formatPaise(d.collectedPaise)} jama`}>
              <div className="bar credit" style={{ height: `${(d.givenPaise / peak) * 46}%` }} />
              <div className="bar payment" style={{ height: `${(d.collectedPaise / peak) * 46}%` }} />
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          {series.map((d) => (
            <div className="bar-label" style={{ flex: 1 }} key={d.dayStart}>{weekdayShort(d.dayStart)}</div>
          ))}
        </div>
        <div className="legend" style={{ marginTop: 10 }}>
          <span><i style={{ background: 'var(--owed)' }} />Udhaar diya</span>
          <span><i style={{ background: 'var(--paid)' }} />Vasool hua</span>
        </div>
      </div>

      {/* ageing — the health of the credit book */}
      <div className="card card-pad">
        <div className="section" style={{ padding: 0, marginBottom: 6 }}>
          <div>
            <h2 style={{ fontSize: 15 }}>Udhaar kitna purana hai</h2>
            <div className="section-sub">Sabse purani bina-chukti entry ke hisaab se</div>
          </div>
        </div>
        {agedTotal === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: '8px 0 0' }}>
            Kisi ka udhaar baaki nahi. Khata poora saaf hai.
          </p>
        ) : (
          ageing.map((b, i) => (
            <div className="age-row" key={b.label}>
              <span className="age-label">{b.label} din</span>
              <span className="age-track">
                <span
                  className="age-fill"
                  style={{
                    width: `${(b.paise / agedTotal) * 100}%`,
                    background: ['#1f7a52', '#9a7b00', '#b06a1a', '#b3271a'][i]
                  }}
                />
              </span>
              <span className="age-value num">{formatPaise(b.paise)}</span>
            </div>
          ))
        )}
      </div>

      {topDebtors.length > 0 && (
        <>
          <div className="section"><h2 style={{ fontSize: 15 }}>Sabse zyada baaki</h2></div>
          <div className="rows">
            {topDebtors.map((c, i) => (
              <button key={c.id} className="row" onClick={() => onOpenCustomer(c.id)}>
                <span style={{ width: 18, textAlign: 'center', fontWeight: 800, color: 'var(--ink-4)', fontSize: 13 }}>
                  {i + 1}
                </span>
                <span className="avatar sm" style={{ background: avatarColor(c.name) }} aria-hidden="true">
                  {initials(c.name)}
                </span>
                <span className="row-body">
                  <span className="row-title" style={{ display: 'block', fontSize: 15 }}>{c.name}</span>
                  <span className="row-sub" style={{ display: 'block' }}>{c.daysOverdue} din purana</span>
                </span>
                <span className="row-amt num owed">{formatPaise(c.balancePaise)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
