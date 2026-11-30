import { useNow, longDate, greetKeyFor } from '../lib/clock.js'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, relativeDay, clockTime, weekdayShort } from '../lib/display.js'
import { t } from '../lib/i18n.js'
import { AnimatedAmount, EmptyState, TrendBars, Legend } from '../components/ui.jsx'
import {
  Mic, ArrowUp, ArrowDown, Users, Book, Bell, TrendUp, Wallet, Plus, Back
} from '../components/icons.jsx'

/**
 * Dashboard — what the owner sees first.
 *
 * Every figure comes from the ledger projection, which derives from stored
 * transactions. Nothing here is a placeholder, and when there is no data the
 * screen says so plainly rather than showing zeroes dressed up as insight.
 */
export default function DashboardScreen ({
  lang, shop, summary, customers, recent, series, overdueCount,
  onVoice, onAddEntry, onOpenCustomer, onGoCustomers, onGoActivity, onGoReminders
}) {
  // A live clock rather than a value fixed at mount: the greeting used to be
  // keyed on the language alone and the date on nothing, so a counter-top phone
  // greeted "Suprabhat" at closing time and showed yesterday's date after
  // midnight. useNow re-renders only when one of those would actually change.
  const now = useNow()
  const greeting = greetFor(now.getHours(), lang)
  const dateLabel = longDate(now, lang)

  const owing = customers.filter((c) => c.balancePaise > 0)
  const topDues = owing.slice(0, 4)
  const hasAnything = summary.transactionCount > 0

  return (
    <div className="page">
      {/* greeting */}
      <div className="greet">
        <div style={{ minWidth: 0 }}>
          <div className="greet-hi">
            {greeting}{shop?.ownerName ? `, ${shop.ownerName}` : ''}
          </div>
          <div className="greet-date">{dateLabel}</div>
        </div>
      </div>

      <div className="dash-grid">
        {/* the primary financial highlight */}
        <div className="hero dash-full">
          <div className="hero-eyebrow">{t(lang, 'totalOutstanding')}</div>
          <div className="hero-amount">
            <AnimatedAmount paise={summary.outstandingPaise} />
          </div>
          <div className="hero-meta">
            {owing.length === 0
              ? 'Kisi ka udhaar baaki nahi'
              : `${owing.length} ${owing.length === 1 ? 'grahak se' : 'grahakon se'} · ${customers.length} khate me`}
          </div>

          <div className="hero-split">
            <div className="hero-cell">
              <div className="hero-cell-label">
                <span className="hero-dot" style={{ background: 'var(--clay-500)' }} />
                {t(lang, 'youGaveToday')}
              </div>
              <div className="hero-cell-value num">{formatPaise(summary.givenPaise)}</div>
            </div>
            <div className="hero-cell">
              <div className="hero-cell-label">
                <span className="hero-dot" style={{ background: 'var(--emerald-400)' }} />
                {t(lang, 'collectedToday')}
              </div>
              <div className="hero-cell-value num" style={{ color: 'var(--emerald-400)' }}>
                {formatPaise(summary.collectedPaise)}
              </div>
            </div>
            <div className="hero-cell">
              <div className="hero-cell-label">{t(lang, 'secToday')}</div>
              <div className="hero-cell-value num">{summary.count}</div>
            </div>
          </div>
        </div>

        {/* quick actions */}
        <div className="quick dash-full">
          <button className="quick-btn" onClick={onVoice}>
            <span className="quick-icon" style={{ background: 'var(--forest-50)', color: 'var(--forest-700)' }}>
              <Mic />
            </span>
            <span className="quick-label">Bol kar<br />likhiye</span>
          </button>
          <button className="quick-btn" onClick={() => onAddEntry('credit')}>
            <span className="quick-icon" style={{ background: 'var(--debt-bg)', color: 'var(--debt)' }}>
              <ArrowUp />
            </span>
            <span className="quick-label">Udhaar<br />dijiye</span>
          </button>
          <button className="quick-btn" onClick={() => onAddEntry('payment')}>
            <span className="quick-icon" style={{ background: 'var(--paid-bg)', color: 'var(--paid)' }}>
              <ArrowDown />
            </span>
            <span className="quick-label">Jama<br />lijiye</span>
          </button>
        </div>

        {/* counts */}
        <div className="stats dash-full">
          <button className="stat" onClick={onGoCustomers}>
            <span className="stat-top">
              <span className="stat-chip" style={{ background: 'var(--forest-50)', color: 'var(--forest-700)' }}>
                <Users />
              </span>
              <span className="stat-label">Grahak</span>
            </span>
            <span className="stat-value num">{customers.length}</span>
            <span className="stat-note">{owing.length} ke paise baaki</span>
          </button>

          <button className="stat" onClick={onGoReminders}>
            <span className="stat-top">
              <span className="stat-chip" style={{ background: 'var(--amber-50)', color: 'var(--amber-700)' }}>
                <Bell />
              </span>
              <span className="stat-label">Yaad dilana</span>
            </span>
            <span className="stat-value num">{overdueCount}</span>
            <span className="stat-note">7+ din purane</span>
          </button>

          <button className="stat" onClick={onGoActivity}>
            <span className="stat-top">
              <span className="stat-chip" style={{ background: 'var(--paid-bg)', color: 'var(--paid)' }}>
                <TrendUp />
              </span>
              <span className="stat-label">30 din vasooli</span>
            </span>
            <span className="stat-value num paid">{formatPaise(summary.collected30Paise)}</span>
            <span className="stat-note">
              {summary.rate30 === null ? 'koi udhaar nahi diya' : `${Math.round(summary.rate30 * 100)}% udhaar ka`}
            </span>
          </button>

          <button className="stat" onClick={onGoActivity}>
            <span className="stat-top">
              <span className="stat-chip" style={{ background: 'var(--debt-bg)', color: 'var(--debt)' }}>
                <Wallet />
              </span>
              <span className="stat-label">30 din udhaar</span>
            </span>
            <span className="stat-value num owed">{formatPaise(summary.given30Paise)}</span>
            <span className="stat-note">{summary.activeCustomers} grahakon ko</span>
          </button>
        </div>

        {/* performance */}
        <div className="card card-pad">
          <div className="section" style={{ marginBottom: 14 }}>
            <div>
              <div className="section-eyebrow">{t(lang, 'secPerformance')}</div>
              <h2 style={{ fontSize: 15.5 }}>Pichhle 14 din</h2>
            </div>
            <button className="section-link" onClick={onGoActivity}>Poora<Back style={{ transform: 'rotate(180deg)' }} /></button>
          </div>

          {hasAnything ? (
            <>
              <TrendBars series={series} labelFor={(ts) => weekdayShort(ts)} />
              <div style={{ marginTop: 14 }}>
                <Legend items={[
                  { label: 'Udhaar diya', color: 'var(--clay-500)' },
                  { label: 'Vasool hua', color: 'var(--emerald-500)' }
                ]} />
              </div>
            </>
          ) : (
            <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: '4px 0 0', lineHeight: 1.6 }}>
              Jaise hi kuch entries hongi, yahan rozana ka hisaab dikhne lagega.
            </p>
          )}
        </div>

        {/* dues */}
        <div className="card card-pad">
          <div className="section" style={{ marginBottom: 12 }}>
            <div>
              <div className="section-eyebrow">{t(lang, 'secOutstanding')}</div>
              <h2 style={{ fontSize: 15.5 }}>Sabse zyada udhaar</h2>
            </div>
            {owing.length > 4 && (
              <button className="section-link" onClick={onGoCustomers}>Sab<Back style={{ transform: 'rotate(180deg)' }} /></button>
            )}
          </div>

          {topDues.length === 0 ? (
            <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: 0, lineHeight: 1.6 }}>
              Kisi ka udhaar baaki nahi. Khata poora saaf hai.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {topDues.map((c) => (
                <button key={c.id} className="txn" onClick={() => onOpenCustomer(c.id)}>
                  <span className="avatar sm" style={{ background: avatarColor(c.name) }} aria-hidden="true">
                    {initials(c.name)}
                  </span>
                  <span className="txn-body">
                    <span className="txn-title" style={{ display: 'block' }}>{c.name}</span>
                    <span className="txn-meta" style={{ display: 'block' }}>
                      {c.daysOverdue > 0 ? `${c.daysOverdue} din purana` : 'aaj hi'}
                    </span>
                  </span>
                  <span className="txn-amt num owed">{formatPaise(c.balancePaise)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* recent activity */}
        <div className="dash-full">
          <div className="section" style={{ marginBottom: 10 }}>
            <div>
              <div className="section-eyebrow">{t(lang, 'secActivity')}</div>
              <h2 style={{ fontSize: 15.5 }}>Haal ki entries</h2>
            </div>
            {recent.length > 0 && (
              <button className="section-link" onClick={onGoActivity}>Sab dekhein<Back style={{ transform: 'rotate(180deg)' }} /></button>
            )}
          </div>

          {recent.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={Book}
                title="Khata abhi khali hai"
                body="Mic dabakar boliye — jaise &ldquo;Ramesh ji ke naam 250 likh do&rdquo;. Grahak apne aap ban jayega."
                action={<button className="btn btn-primary" onClick={onVoice}><Mic /> Bol kar shuru kijiye</button>}
              />
            </div>
          ) : (
            <div className="card card-tight">
              {recent.map((txn) => {
                const c = customers.find((x) => x.id === txn.customerId)
                return (
                  <button
                    key={txn.id}
                    className={`txn${txn.reversedBy ? ' reversed' : ''}`}
                    onClick={() => c && onOpenCustomer(c.id)}
                  >
                    <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                      {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                    </span>
                    <span className="txn-body">
                      <span className="txn-title" style={{ display: 'block' }}>{c?.name || 'Unknown'}</span>
                      <span className="txn-meta" style={{ display: 'block' }}>
                        {relativeDay(txn.at, lang)}, {clockTime(txn.at)}
                        {txn.source === 'voice' && ' · bol kar'}
                        {txn.reversalOf && ' · wapsi'}
                        {txn.note ? ` · ${txn.note}` : ''}
                      </span>
                    </span>
                    <span className={`txn-amt num ${txn.type === 'credit' ? 'owed' : 'paid'}`}>
                      {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function greetFor (hour, lang) {
  // The hour bands live in clock.js so the greeting and the refresh trigger
  // cannot drift apart: useNow re-renders exactly when this answer changes.
  const key = greetKeyFor(hour)
  return {
    'hi-IN': { morning: 'Suprabhat', afternoon: 'Namaste', evening: 'Shubh sandhya', night: 'Namaste' },
    'kn-IN': { morning: 'Shubhodaya', afternoon: 'Namaskara', evening: 'Shubh sanje', night: 'Namaskara' },
    'ta-IN': { morning: 'Kaalai vanakkam', afternoon: 'Vanakkam', evening: 'Maalai vanakkam', night: 'Vanakkam' },
    'en-IN': { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Hello' }
  }[lang]?.[key] || 'Namaste'
}
