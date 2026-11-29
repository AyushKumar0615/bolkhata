import { formatPaise } from '../data/money.js'
import { splitAmount, initials, avatarColor, relativeDay } from '../lib/display.js'
import { t } from '../lib/i18n.js'
import { Mic, Stop, Keyboard, Speaker, Alert, ArrowUp, ArrowDown } from '../components/icons.jsx'

const EXAMPLES = {
  'hi-IN': [
    'Ramesh ji ke naam 250 likh do',
    'Sunita ne 500 diye',
    'Aaj kitna collection hua?',
    'Ramesh ka kitna baaki hai?'
  ],
  'kn-IN': ['Lakshmi akka ge 250 bareyiri', 'Lakshmi akka 500 kottru', 'Eshtu baaki ide?'],
  'ta-IN': ['Murugan kitta 150 kadan ezhudhu', 'Murugan 300 kuduthanga', 'Evvalavu baaki?'],
  'en-IN': ['Credit 250 for Ramesh ji', 'Sunita paid 500', 'How much collection today?']
}

/**
 * Home. A live dashboard the owner can read at a glance, then the mic —
 * which is the only control that matters most of the day.
 */
export default function VoiceScreen ({
  lang, phase, transcript, interim, error, answer, summary, recent, customers,
  sttSupported, onStart, onStop, onManual, onExample, onOpenCustomer, onSeeAll
}) {
  const listening = phase === 'listening'
  const working = phase === 'thinking' || phase === 'saving'
  const hero = splitAmount(summary.outstandingPaise)

  const status = listening
    ? { main: t(lang, 'listening'), sub: 'Bolते जाइए, ruk kar nahi' }
    : working
      ? { main: t(lang, 'thinking'), sub: '' }
      : phase === 'saved'
        ? { main: t(lang, 'saved'), sub: '' }
        : { main: t(lang, 'tapToSpeak'), sub: sttSupported ? 'Jaise "Ramesh ji ke naam 250 likh do"' : 'Is browser me voice nahi chalti' }

  return (
    <div className="page">
      {/* --- dashboard, computed from stored transactions --- */}
      <div className="hero">
        <div className="hero-label">{t(lang, 'totalOutstanding')}</div>
        <div className="hero-amount num">
          <span className="cur">{hero.symbol}</span>{hero.value}
        </div>
        <div className="hero-meta">
          {summary.owingCount === 0
            ? 'Kisi ka udhaar baaki nahi'
            : `${summary.owingCount} logon se · ${summary.customerCount} grahak khate me`}
        </div>
        <div className="hero-split">
          <div className="hero-cell">
            <div className="hero-cell-label">{t(lang, 'youGaveToday')}</div>
            <div className="hero-cell-value num">{formatPaise(summary.givenPaise)}</div>
          </div>
          <div className="hero-cell">
            <div className="hero-cell-label">{t(lang, 'collectedToday')}</div>
            <div className="hero-cell-value num" style={{ color: '#86e0b0' }}>
              {formatPaise(summary.collectedPaise)}
            </div>
          </div>
          <div className="hero-cell">
            <div className="hero-cell-label">Entries</div>
            <div className="hero-cell-value num">{summary.count}</div>
          </div>
        </div>
      </div>

      {/* --- the mic --- */}
      <div className="mic-stage">
        <button
          className="mic"
          data-state={listening ? 'listening' : working ? 'working' : 'idle'}
          onClick={listening ? onStop : onStart}
          disabled={working || !sttSupported}
          aria-label={listening ? 'Stop listening' : 'Start speaking'}
        >
          {listening ? <Stop /> : working ? <span className="spinner" style={{ borderTopColor: '#fff', width: 30, height: 30 }} /> : <Mic />}
        </button>

        {listening && (
          <div className="wave" aria-hidden="true">
            <i /><i /><i /><i /><i />
          </div>
        )}

        <div className="mic-status" role="status" aria-live="polite">
          <strong>{status.main}</strong>
          {status.sub && <span>{status.sub}</span>}
        </div>

        {(transcript || interim || error) && (
          <div
            className="transcript"
            data-interim={!!interim && !transcript}
            data-error={!!error}
          >
            {error || (transcript ? `"${transcript}"` : interim)}
          </div>
        )}

        {answer && <AnswerCard lang={lang} answer={answer} onOpenCustomer={onOpenCustomer} />}

        {!listening && !working && !answer && (
          <div className="chips">
            {(EXAMPLES[lang] || EXAMPLES['en-IN']).map((ex) => (
              <button key={ex} className="chip" onClick={() => onExample(ex)}>{ex}</button>
            ))}
          </div>
        )}

        <button className="btn btn-outline btn-sm" onClick={onManual}>
          <Keyboard /> {t(lang, 'addManually')}
        </button>
      </div>

      {/* --- recent activity --- */}
      {recent.length > 0 && (
        <>
          <div className="section">
            <h2>Aaj ka kaam</h2>
            <button className="section-link" onClick={onSeeAll}>Sab dekhein</button>
          </div>
          <div className="card card-pad" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {recent.map((txn) => {
              const c = customers.find((x) => x.id === txn.customerId)
              return (
                <button
                  key={txn.id}
                  className={`txn${txn.reversedBy ? ' reversed' : ''}`}
                  style={{ width: '100%', textAlign: 'left' }}
                  onClick={() => c && onOpenCustomer(c.id)}
                >
                  <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                    {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                  </span>
                  <span className="txn-body">
                    <span className="txn-title" style={{ display: 'block' }}>{c?.name || 'Unknown'}</span>
                    <span className="txn-meta" style={{ display: 'block' }}>
                      {relativeDay(txn.at, lang)}
                      {txn.source === 'voice' && ' · 🎙'}
                      {txn.reversalOf && ' · wapas liya'}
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
        </>
      )}
    </div>
  )
}

/** Spoken-question answer, shown as well as read aloud. */
function AnswerCard ({ lang, answer, onOpenCustomer }) {
  return (
    <div className="card card-pad" style={{ width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-3)', fontSize: 12.5, fontWeight: 600 }}>
        <Speaker style={{ width: 15, height: 15 }} />
        {answer.title}
      </div>
      <div
        className="num"
        style={{
          fontSize: 34, fontWeight: 800, letterSpacing: '-.03em', marginTop: 6,
          color: answer.tone === 'paid' ? 'var(--paid)' : answer.tone === 'owed' ? 'var(--owed)' : 'var(--ink)'
        }}
      >
        {formatPaise(answer.amountPaise)}
      </div>
      {answer.meta && <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 4 }}>{answer.meta}</div>}

      {answer.note && (
        <div className="notice" style={{ marginTop: 12 }}>
          <Alert /><span>{answer.note}</span>
        </div>
      )}

      {answer.people?.length > 0 && (
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {answer.people.map((p) => (
            <button
              key={p.id}
              onClick={() => onOpenCustomer(p.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', width: '100%', textAlign: 'left' }}
            >
              <span className="avatar sm" style={{ background: avatarColor(p.name) }} aria-hidden="true">
                {initials(p.name)}
              </span>
              <span style={{ flex: 1, fontSize: 14.5, fontWeight: 600 }}>{p.name}</span>
              <span className="num owed" style={{ fontWeight: 700, fontSize: 14.5 }}>
                {formatPaise(p.balancePaise)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
