import { useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor } from '../lib/display.js'
import { t } from '../lib/i18n.js'
import { useAudioLevel } from '../hooks/useAudioLevel.js'
import { EmptyState } from '../components/ui.jsx'
import {
  Mic, Stop, Keyboard, Speaker, Alert, ArrowUp, ArrowDown, Sparkle, User, Wallet
} from '../components/icons.jsx'

const BANDS = 22

const EXAMPLES = {
  'hi-IN': [
    'Ramesh ji ke naam 250 rupaye likh do',
    'Sunita ne 500 diye',
    'Aaj kitna collection hua?',
    'Ramesh ka kitna baaki hai?'
  ],
  'kn-IN': ['Lakshmi akka ge 250 bareyiri', 'Lakshmi akka 500 kottru', 'Eshtu baaki ide?'],
  'ta-IN': ['Murugan kitta 150 kadan ezhudhu', 'Murugan 300 kuduthanga', 'Evvalavu baaki?'],
  'en-IN': ['Credit 250 for Ramesh ji', 'Sunita paid 500', 'How much collection today?']
}

/**
 * The voice screen — the product's signature.
 *
 * The waveform is driven by real microphone levels, not a looping animation.
 * That is a deliberate choice: flat bars tell the owner the mic is not
 * hearing them, where a decorative animation would cheerfully imply it is.
 */
export default function VoiceScreen ({
  lang, phase, transcript, interim, error, answer, drafts, customers,
  sttSupported, onStart, onStop, onManual, onExample, onOpenCustomer
}) {
  const listening = phase === 'listening'
  const working = phase === 'thinking' || phase === 'saving'

  const { levels, peak, supported: levelsSupported } = useAudioLevel(listening, BANDS)

  // Halo breathes with the loudest band, clamped so it never looks frantic.
  const haloScale = listening ? 1 + Math.min(0.42, peak * 0.55) : 1

  const status = useMemo(() => {
    if (listening) return { main: t(lang, 'listening'), sub: 'Bolte jaiye — ruk kar nahi' }
    if (phase === 'thinking') return { main: t(lang, 'thinking'), sub: 'Naam aur amount nikaal rahe hain' }
    if (phase === 'saving') return { main: 'Likh rahe hain…', sub: '' }
    if (phase === 'saved') return { main: t(lang, 'saved'), sub: '' }
    if (!sttSupported) return { main: 'Voice yahan nahi chalti', sub: 'Chrome, Edge ya Safari kholiye' }
    return { main: t(lang, 'tapToSpeak'), sub: 'Jaise "Ramesh ji ke naam 250 likh do"' }
  }, [listening, phase, lang, sttSupported])

  const draft = drafts?.[0] || null

  return (
    <div className="voice">
      <div className="voice-stage">
        <div className="mic-wrap">
          {listening && (
            <>
              <span className="mic-halo" style={{ '--level': haloScale }} aria-hidden="true" />
              <span className="mic-ring" aria-hidden="true" />
              <span className="mic-ring" aria-hidden="true" />
            </>
          )}
          <button
            className="mic"
            data-state={listening ? 'listening' : working ? 'working' : 'idle'}
            onClick={listening ? onStop : onStart}
            disabled={working || !sttSupported}
            aria-label={listening ? 'Stop listening' : 'Start speaking'}
          >
            {listening
              ? <Stop />
              : working
                ? <span className="spinner" style={{ width: 34, height: 34, borderTopColor: '#fff', borderColor: 'rgba(255,255,255,.3)', borderTopWidth: 3 }} />
                : <Mic />}
          </button>
        </div>

        {/* waveform — real levels while listening, gentle idle otherwise */}
        <div className="waveform" data-idle={!listening || !levelsSupported} aria-hidden="true">
          {Array.from({ length: BANDS }).map((_, i) => (
            <i
              key={i}
              style={listening && levelsSupported
                ? { height: `${4 + levels[i] * 40}px` }
                : undefined}
            />
          ))}
        </div>

        <div className="voice-status" role="status" aria-live="polite">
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

        {/* what we extracted, before anything is written */}
        {draft && phase === 'confirm' && (
          <div className="extract">
            <div className="extract-cell">
              <div className="extract-label">Grahak</div>
              <div className="extract-value">{draft.chosenName || '—'}</div>
            </div>
            <div className="extract-cell">
              <div className="extract-label">{t(lang, 'amount')}</div>
              <div className="extract-value num">{formatPaise(draft.chosenAmountPaise)}</div>
            </div>
            <div className="extract-cell wide">
              <div className="extract-label">Kis tarah ki entry</div>
              <div
                className="extract-value"
                style={{ color: draft.chosenType === 'credit' ? 'var(--debt)' : 'var(--paid)' }}
              >
                {draft.chosenType === 'credit' ? t(lang, 'credit') + ' (baaki badhega)' : t(lang, 'payment') + ' (baaki ghatega)'}
              </div>
            </div>
          </div>
        )}

        {/* spoken answer to a question */}
        {answer && <AnswerCard lang={lang} answer={answer} onOpenCustomer={onOpenCustomer} />}

        {/* what Bolkhata said back */}
        {answer?.spoken && (
          <div className="said">
            <Speaker />
            <span>{answer.spoken}</span>
          </div>
        )}

        {!listening && !working && !answer && phase !== 'confirm' && (
          <>
            {!sttSupported && (
              <EmptyState
                icon={Keyboard}
                title="Is browser me voice nahi chalti"
                body="Web Speech API chahiye — Chrome, Edge ya Safari me kholiye. Tab tak keyboard se likhiye, ya neeche ke example dabakar dekhiye ki entry kaise banti hai."
                action={<button className="btn btn-primary" onClick={onManual}><Keyboard /> Type karke likhiye</button>}
              />
            )}
            {/* Examples stay available without a mic: tapping one runs the
                same parser the microphone feeds, so the flow can still be
                seen and tested on a browser that cannot listen. */}
            <div className="chips">
              {(EXAMPLES[lang] || EXAMPLES['en-IN']).map((ex) => (
                <button key={ex} className="chip" onClick={() => onExample(ex)}>{ex}</button>
              ))}
            </div>
          </>
        )}
      </div>

      {sttSupported && (
        <button className="btn btn-outline" onClick={onManual} style={{ alignSelf: 'center' }}>
          <Keyboard /> {t(lang, 'addManually')}
        </button>
      )}

      {listening && !levelsSupported && (
        <p style={{ fontSize: 11.5, color: 'var(--ink-4)', textAlign: 'center', margin: 0 }}>
          Audio level nahi mil raha — sunna phir bhi chalu hai.
        </p>
      )}
    </div>
  )
}

function AnswerCard ({ lang, answer, onOpenCustomer }) {
  return (
    <div className="card card-pad" style={{ width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-4)', fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>
        <Sparkle style={{ width: 13, height: 13 }} />
        {answer.title}
      </div>
      <div
        className="num"
        style={{
          fontSize: 36, fontWeight: 700, letterSpacing: '-.04em', marginTop: 8,
          color: answer.tone === 'paid' ? 'var(--paid)' : answer.tone === 'owed' ? 'var(--debt)' : 'var(--ink)'
        }}
      >
        {formatPaise(answer.amountPaise)}
      </div>
      {answer.meta && (
        <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 5 }}>{answer.meta}</div>
      )}

      {answer.note && (
        <div className="notice" style={{ marginTop: 14 }}>
          <Alert /><span>{answer.note}</span>
        </div>
      )}

      {answer.people?.length > 0 && (
        <div style={{ marginTop: 14 }}>
          {answer.people.map((p) => (
            <button key={p.id} className="txn" onClick={() => onOpenCustomer(p.id)}>
              <span className="avatar sm" style={{ background: avatarColor(p.name) }} aria-hidden="true">
                {initials(p.name)}
              </span>
              <span className="txn-body">
                <span className="txn-title" style={{ display: 'block' }}>{p.name}</span>
                {p.daysOverdue > 0 && (
                  <span className="txn-meta" style={{ display: 'block' }}>{p.daysOverdue} din purana</span>
                )}
              </span>
              <span className="txn-amt num owed">{formatPaise(p.balancePaise)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
