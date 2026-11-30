import { useState, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { groupByDay, clockTime, weekdayShort, shortDate, initials, avatarColor } from '../lib/display.js'
import { startOfDay, DAY_MS } from '../data/ledger.js'
import { t } from '../lib/i18n.js'
import { TrendBars, Legend, SplitBar, EmptyState } from '../components/ui.jsx'
import { Search, X, ArrowUp, ArrowDown, FileText, Chart, TrendUp } from '../components/icons.jsx'

const RANGES = [
  { id: 7, label: '7 din', bucket: 'day' },
  { id: 30, label: '30 din', bucket: 'week' },
  { id: 90, label: '90 din', bucket: 'month' }
]

/**
 * History and analytics.
 *
 * Every figure is computed from stored transactions at render time. Nothing
 * is cached and nothing is invented — if a number looks wrong, the rows
 * underneath it show why.
 */
export default function ActivityScreen ({ lang, ledger, customers, onOpenCustomer }) {
  const [tab, setTab] = useState('history')

  return (
    <div className="page">
      <div className="section">
        <div>
          <div className="section-eyebrow">Hisaab</div>
          <h2>{ledger.transactions.length} entries</h2>
          <div className="section-sub">Poora record, shuru se</div>
        </div>
      </div>

      <div className="segment">
        {/* data-tab, like data-nav on the destinations: a stable handle so
            tests and tooling do not select these by their visible label,
            which changes with the language. */}
        <button data-tab="history" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>{t(lang, 'tabHistory')}</button>
        <button data-tab="analytics" aria-pressed={tab === 'analytics'} onClick={() => setTab('analytics')}>{t(lang, 'tabAnalytics')}</button>
      </div>

      {tab === 'history'
        ? <History lang={lang} ledger={ledger} customers={customers} onOpenCustomer={onOpenCustomer} />
        : <Analytics lang={lang} ledger={ledger} onOpenCustomer={onOpenCustomer} />}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function History ({ lang, ledger, customers, onOpenCustomer }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')

  const nameById = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers])

  const transactions = useMemo(() => {
    let all = [...ledger.transactions].sort((a, b) => b.at - a.at)
    if (kind !== 'all') all = all.filter((t) => t.type === kind)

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
  }, [ledger.version, query, kind, nameById])

  const groups = useMemo(() => groupByDay(transactions, lang), [transactions, lang])

  return (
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

      <div className="segment">
        <button aria-pressed={kind === 'all'} onClick={() => setKind('all')}>Sab</button>
        <button className="credit" aria-pressed={kind === 'credit'} onClick={() => setKind('credit')}>Udhaar</button>
        <button className="payment" aria-pressed={kind === 'payment'} onClick={() => setKind('payment')}>Jama</button>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={query || kind !== 'all' ? 'Kuch nahi mila' : 'Abhi koi entry nahi'}
          body={query || kind !== 'all'
            ? 'Doosre shabd ya filter se dhoondhiye.'
            : 'Mic dabakar pehli entry boliye.'}
        />
      ) : (
        groups.map((g) => (
          <div key={g.dayStart}>
            <div className="list-group-label">
              {g.label}
              <span>{dayTotals(g.items)}</span>
            </div>
            <div className="card card-tight">
              {g.items.map((txn) => (
                <button
                  key={txn.id}
                  className={`txn${txn.reversedBy ? ' reversed' : ''}`}
                  onClick={() => onOpenCustomer(txn.customerId)}
                >
                  <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                    {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                  </span>
                  <span className="txn-body">
                    <span className="txn-title" style={{ display: 'block' }}>
                      {nameById.get(txn.customerId) || 'Unknown'}
                      {txn.source === 'demo' && <span className="pill demo">demo</span>}
                      {txn.reversalOf && <span className="pill quiet">wapsi</span>}
                    </span>
                    <span className="txn-meta" style={{ display: 'block' }}>
                      {clockTime(txn.at)}
                      {txn.source === 'voice' && ' · bol kar'}
                      {txn.reversedBy && ' · wapas li gayi'}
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

/* ------------------------------------------------------------------ */

function Analytics ({ lang, ledger, onOpenCustomer }) {
  const [range, setRange] = useState(30)
  const cfg = RANGES.find((r) => r.id === range) || RANGES[1]

  const series = useMemo(
    () => bucketedSeries(ledger.transactions, range, cfg.bucket),
    [ledger.version, range, cfg.bucket]
  )
  const stats = useMemo(() => ledger.collectionStats(range), [ledger.version, range])
  const ageing = useMemo(() => ledger.ageingBuckets(), [ledger.version])
  const withBalances = useMemo(() => ledger.withBalances(), [ledger.version])

  const agedTotal = ageing.reduce((s, b) => s + b.paise, 0)
  const topDebtors = withBalances.filter((c) => c.balancePaise > 0).slice(0, 5)
  const outstanding = withBalances
    .filter((c) => c.balancePaise > 0)
    .reduce((s, c) => s + c.balancePaise, 0)

  if (ledger.transactions.length === 0) {
    return (
      <EmptyState
        icon={Chart}
        title="Abhi dikhane ko kuch nahi"
        body="Kuch entries ke baad yahan rozana ka trend, vasooli ki dar aur udhaar ki umar dikhegi."
      />
    )
  }

  return (
    <>
      <div className="segment">
        {RANGES.map((r) => (
          <button key={r.id} aria-pressed={range === r.id} onClick={() => setRange(r.id)}>
            {r.label}
          </button>
        ))}
      </div>

      {/* headline figures for the chosen window */}
      <div className="stats">
        <div className="stat">
          <span className="stat-label">Udhaar diya</span>
          <span className="stat-value num owed">{formatPaise(stats.givenPaise)}</span>
          <span className="stat-note">{cfg.label} me</span>
        </div>
        <div className="stat">
          <span className="stat-label">Vasool hua</span>
          <span className="stat-value num paid">{formatPaise(stats.collectedPaise)}</span>
          <span className="stat-note">{cfg.label} me</span>
        </div>
        <div className="stat">
          <span className="stat-label">Vasooli dar</span>
          <span className="stat-value num">
            {stats.rate === null ? '—' : `${Math.round(stats.rate * 100)}%`}
          </span>
          <span className="stat-note">
            {stats.rate === null ? 'koi udhaar nahi diya' : 'diye gaye udhaar ka hissa'}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">Active grahak</span>
          <span className="stat-value num">{stats.activeCustomers}</span>
          <span className="stat-note">{cfg.label} me</span>
        </div>
      </div>

      {/* trend */}
      <div className="card card-pad">
        <div className="section" style={{ marginBottom: 14 }}>
          <div>
            <div className="section-eyebrow">{t(lang, 'secTrend')}</div>
            <h2 style={{ fontSize: 15.5 }}>
              {cfg.bucket === 'day' ? 'Rozana' : cfg.bucket === 'week' ? 'Haftewar' : 'Mahinewar'}
            </h2>
          </div>
        </div>
        <TrendBars
          series={series}
          labelFor={(ts) => cfg.bucket === 'day' ? weekdayShort(ts) : shortDate(ts)}
          highlightToday={cfg.bucket === 'day'}
        />
        <div style={{ marginTop: 14 }}>
          <Legend items={[
            { label: 'Udhaar diya', color: 'var(--clay-500)' },
            { label: 'Vasool hua', color: 'var(--emerald-500)' }
          ]} />
        </div>
      </div>

      {/* credit vs repayment */}
      <div className="card card-pad">
        <div className="section" style={{ marginBottom: 12 }}>
          <div>
            <div className="section-eyebrow">Tulna</div>
            <h2 style={{ fontSize: 15.5 }}>Udhaar aur vasooli</h2>
          </div>
        </div>
        {stats.givenPaise === 0 && stats.collectedPaise === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: 0 }}>
            Is samay me koi entry nahi hui.
          </p>
        ) : (
          <>
            <SplitBar givenPaise={stats.givenPaise} collectedPaise={stats.collectedPaise} />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>Udhaar</div>
                <div className="num owed" style={{ fontSize: 16, fontWeight: 700 }}>
                  {formatPaise(stats.givenPaise)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>Vasooli</div>
                <div className="num paid" style={{ fontSize: 16, fontWeight: 700 }}>
                  {formatPaise(stats.collectedPaise)}
                </div>
              </div>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 12, lineHeight: 1.55 }}>
              {stats.rate === null
                ? 'Is samay me koi udhaar nahi diya gaya.'
                : stats.rate >= 1
                  ? 'Jitna udhaar diya, usse zyada vasool hua — purana baaki bhi kam hua.'
                  : `Diye gaye har ₹100 me se ₹${Math.round(stats.rate * 100)} wapas aaye.`}
            </div>
          </>
        )}
      </div>

      {/* ageing */}
      <div className="card card-pad">
        <div className="section" style={{ marginBottom: 10 }}>
          <div>
            <div className="section-eyebrow">Umar</div>
            <h2 style={{ fontSize: 15.5 }}>Udhaar kitna purana hai</h2>
            <div className="section-sub">Sabse purani bina-chukti entry ke hisaab se</div>
          </div>
        </div>
        {agedTotal === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: 0 }}>
            Kisi ka udhaar baaki nahi. Khata poora saaf hai.
          </p>
        ) : (
          <>
            {ageing.map((b, i) => (
              <div className="age-row" key={b.label}>
                <span className="age-label">{b.label} din</span>
                <span className="age-track">
                  <span
                    className="age-fill"
                    style={{
                      width: `${(b.paise / agedTotal) * 100}%`,
                      background: ['var(--emerald-500)', 'var(--amber-500)', '#C97A1F', 'var(--clay-500)'][i]
                    }}
                  />
                </span>
                <span className="age-value num">{formatPaise(b.paise)}</span>
              </div>
            ))}
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10 }}>
              Kul baaki <b className="num">{formatPaise(outstanding)}</b>
            </div>
          </>
        )}
      </div>

      {/* top customers */}
      {topDebtors.length > 0 && (
        <>
          <div className="section">
            <div>
              <div className="section-eyebrow">Grahak</div>
              <h2 style={{ fontSize: 15.5 }}>Sabse zyada baaki</h2>
            </div>
          </div>
          <div className="rows">
            {topDebtors.map((c, i) => (
              <button key={c.id} className="row" onClick={() => onOpenCustomer(c.id)}>
                <span style={{ width: 16, textAlign: 'center', fontWeight: 800, color: 'var(--ink-4)', fontSize: 13 }}>
                  {i + 1}
                </span>
                <span className="avatar sm" style={{ background: avatarColor(c.name) }} aria-hidden="true">
                  {initials(c.name)}
                </span>
                <span className="row-body">
                  <span className="row-title" style={{ display: 'block', fontSize: 15 }}>{c.name}</span>
                  <span className="row-sub" style={{ display: 'block' }}>
                    {c.daysOverdue > 0 ? `${c.daysOverdue} din purana` : 'aaj hi'}
                  </span>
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

/**
 * Bucket transactions into day / week / month columns.
 * Pure, so the numbers can be checked against the rows they came from.
 */
export function bucketedSeries (transactions, days, bucket) {
  const today = startOfDay()
  const start = today - (days - 1) * DAY_MS
  const buckets = new Map()

  const keyFor = (ts) => {
    const d = new Date(ts)
    if (bucket === 'month') { d.setDate(1); d.setHours(0, 0, 0, 0); return d.getTime() }
    if (bucket === 'week') {
      d.setHours(0, 0, 0, 0)
      d.setDate(d.getDate() - d.getDay()) // week starts Sunday
      return d.getTime()
    }
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }

  // Seed every bucket in range so gaps render as empty columns, not absences.
  for (let ts = start; ts <= today; ts += DAY_MS) {
    const k = keyFor(ts)
    if (!buckets.has(k)) buckets.set(k, { dayStart: k, givenPaise: 0, collectedPaise: 0, count: 0 })
  }

  for (const t of transactions) {
    if (t.at < start || t.at > today + DAY_MS) continue
    const k = keyFor(t.at)
    const b = buckets.get(k)
    if (!b) continue
    if (t.type === 'credit') b.givenPaise += t.amountPaise
    else b.collectedPaise += t.amountPaise
    b.count++
  }

  return [...buckets.values()].sort((a, b) => a.dayStart - b.dayStart)
}
