import { useState, useRef, useEffect, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, relativeDay, clockTime } from '../lib/display.js'
import { t } from '../lib/i18n.js'
import { TEMPLATES, buildReminder, logReminderOpened, lastRemindedMap, listReminderHistory, CHANNELS } from '../data/reminders.js'
import { EmptyState } from '../components/ui.jsx'
import {
  WhatsApp, Mic, Stop, Check, Phone, Copy, History, Info, Bell, Alert
} from '../components/icons.jsx'

/**
 * Reminders.
 *
 * On honesty: Bolkhata opens a `wa.me` deep link. That hands WhatsApp a
 * pre-filled message — it does not send it, and gives back no delivery
 * receipt. So this screen never says "bhej diya". It records and shows
 * "WhatsApp khola gaya", which is the only thing we actually observed.
 */
export default function RemindersScreen ({ lang, shop, ledger, overdue, onToast, onOpenCustomer }) {
  const [threshold, setThreshold] = useState(7)
  const [template, setTemplate] = useState('gentle')
  const [tab, setTab] = useState('due')
  const [lastReminded, setLastReminded] = useState(new Map())
  const [history, setHistory] = useState(null)

  const shown = useMemo(
    () => overdue.filter((c) => c.daysOverdue >= threshold),
    [overdue, threshold]
  )

  const refresh = () => {
    if (!shop?.id) return
    lastRemindedMap(shop.id).then(setLastReminded)
    listReminderHistory(shop.id, 120).then(setHistory)
  }

  useEffect(refresh, [shop?.id, ledger.version])

  return (
    <div className="page">
      <div className="section">
        <div>
          <div className="section-eyebrow">Yaad dilana</div>
          <h2>
            {shown.length === 0 ? 'Sab theek hai' : `${shown.length} ${shown.length === 1 ? 'grahak' : 'grahakon'} ko`}
          </h2>
          <div className="section-sub">
            {shown.length === 0
              ? `${threshold} din se purana koi udhaar nahi`
              : `${formatPaise(shown.reduce((s, c) => s + c.balancePaise, 0))} baaki`}
          </div>
        </div>
      </div>

      {/* how the WhatsApp link actually works */}
      <div className="notice info">
        <Info />
        <span>
          Bolkhata WhatsApp <b>kholta</b> hai message ke saath — bhejna aapko hai.
          Isliye "bhej diya" kabhi nahi likha jata, sirf "khola gaya" record hota hai.
        </span>
      </div>

      <div className="segment">
        <button aria-pressed={tab === 'due'} onClick={() => setTab('due')}>Baaki</button>
        <button aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
          History {history?.length ? <span style={{ opacity: .6 }}>{history.length}</span> : null}
        </button>
      </div>

      {tab === 'history' ? (
        <ReminderHistory lang={lang} history={history} ledger={ledger} onOpenCustomer={onOpenCustomer} />
      ) : (
        <>
          <div className="segment">
            {[7, 15, 30].map((d) => (
              <button key={d} aria-pressed={threshold === d} onClick={() => setThreshold(d)}>
                {d}+ din
              </button>
            ))}
          </div>

          <div>
            <div className="list-group-label">Message ka andaaz</div>
            <div className="segment">
              {TEMPLATES.map((tpl) => (
                <button key={tpl.id} aria-pressed={template === tpl.id} onClick={() => setTemplate(tpl.id)}>
                  {tpl.label}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 7 }}>
              {TEMPLATES.find((x) => x.id === template)?.hint}
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState
              icon={Check}
              title="Kisi ko yaad dilane ki zarurat nahi"
              body={`${threshold} din se purana koi udhaar baaki nahi hai.`}
            />
          ) : (
            shown.map((c) => (
              <ReminderCard
                key={c.id}
                lang={lang}
                shop={shop}
                customer={c}
                template={template}
                lastReminded={lastReminded.get(c.id)}
                onToast={onToast}
                onOpenCustomer={onOpenCustomer}
                onLogged={refresh}
              />
            ))
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function ReminderCard ({ lang, shop, customer, template, lastReminded, onToast, onOpenCustomer, onLogged }) {
  const [recording, setRecording] = useState(false)
  const [noteUrl, setNoteUrl] = useState(null)
  const [seconds, setSeconds] = useState(0)
  const recorderRef = useRef(null)
  const streamRef = useRef(null)
  const chunksRef = useRef([])
  const timerRef = useRef(null)

  useEffect(() => () => {
    clearInterval(timerRef.current)
    try { streamRef.current?.getTracks().forEach((tr) => tr.stop()) } catch (_) {}
    if (noteUrl) URL.revokeObjectURL(noteUrl)
  }, [noteUrl])

  // Each customer hears it in the language they speak, not the owner's.
  const message = buildReminder(template, customer.lang || lang, {
    shop: shop?.name || 'Bolkhata',
    name: customer.name,
    amount: Math.round(customer.balancePaise / 100),
    days: customer.daysOverdue
  })

  const log = (channel) => {
    logReminderOpened({
      shopId: shop.id,
      customerId: customer.id,
      channel,
      amountPaise: customer.balancePaise,
      template,
      days: customer.daysOverdue
    }).then(onLogged).catch(() => {})
  }

  const openWhatsApp = () => {
    if (!customer.phone) return
    window.open(`https://wa.me/${customer.phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener')
    log(CHANNELS.WHATSAPP)
    onToast('WhatsApp khul gaya — bhejna aapko hai')
  }

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message)
      log(CHANNELS.COPIED)
      onToast('Message copy ho gaya')
    } catch (_) {
      onToast('Copy nahi hua — message select karke copy kijiye', null, 'danger')
    }
  }

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const rec = new MediaRecorder(stream)
      chunksRef.current = []
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data) }
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' })
        setNoteUrl(URL.createObjectURL(blob))
        stream.getTracks().forEach((tr) => tr.stop())
      }
      rec.start()
      recorderRef.current = rec
      setRecording(true)
      setSeconds(0)
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000)
    } catch (_) {
      onToast('Mic permission chahiye', null, 'danger')
    }
  }

  const stopRecording = () => {
    clearInterval(timerRef.current)
    try { recorderRef.current?.stop() } catch (_) {}
    setRecording(false)
  }

  return (
    <div className="card card-pad">
      <button
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left' }}
        onClick={() => onOpenCustomer(customer.id)}
      >
        <span className="avatar" style={{ background: avatarColor(customer.name) }} aria-hidden="true">
          {initials(customer.name)}
        </span>
        <span className="row-body">
          <span className="row-title" style={{ display: 'block' }}>{customer.name}</span>
          <span className="row-sub" style={{ display: 'block' }}>
            {customer.daysOverdue} din purana
            {!customer.phone && ' · number nahi hai'}
          </span>
        </span>
        <span className="row-amt num owed">{formatPaise(customer.balancePaise)}</span>
      </button>

      {lastReminded && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 7, marginTop: 10,
          fontSize: 11.5, color: 'var(--ink-4)', fontWeight: 600
        }}>
          <History style={{ width: 13, height: 13 }} />
          Pichhli baar {relativeDay(lastReminded.at, lang).toLowerCase()} khola gaya
          {lastReminded.channel === CHANNELS.COPIED ? ' (copy)' : ''}
        </div>
      )}

      <div
        style={{
          marginTop: 12, padding: '12px 14px', background: 'var(--paid-bg)',
          borderRadius: '14px 14px 14px 4px', fontSize: 13.5, lineHeight: 1.55,
          color: 'var(--forest-900)', whiteSpace: 'pre-wrap',
          border: '1px solid #CDE7DA'
        }}
      >
        {message}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {customer.phone ? (
          <button className="btn btn-wa" onClick={openWhatsApp} style={{ flex: 1 }}>
            <WhatsApp /> WhatsApp kholiye
          </button>
        ) : (
          <button className="btn btn-outline" onClick={() => onOpenCustomer(customer.id)} style={{ flex: 1 }}>
            <Phone /> Number jodiye
          </button>
        )}
        <button className="btn btn-ghost" onClick={copyMessage} aria-label="Copy message">
          <Copy />
        </button>
      </div>

      <button
        className={`btn btn-sm ${recording ? 'btn-danger' : 'btn-outline'}`}
        onClick={recording ? stopRecording : startRecording}
        style={{ marginTop: 8, width: '100%' }}
      >
        {recording ? <><Stop /> Rok dein ({seconds}s)</> : <><Mic /> {t(lang, 'recordVoice')}</>}
      </button>

      {noteUrl && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <audio src={noteUrl} controls style={{ width: '100%', height: 38 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <a
              className="btn btn-ghost btn-sm"
              href={noteUrl}
              download={`bolkhata-${customer.name.replace(/\s+/g, '-')}.webm`}
            >
              Save
            </a>
            <span style={{ fontSize: 11.5, color: 'var(--ink-4)', flex: 1, minWidth: 170 }}>
              Voice note save hoti hai; WhatsApp me khud attach karni hogi — wa.me
              link audio nahi bhej sakta.
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function ReminderHistory ({ lang, history, ledger, onOpenCustomer }) {
  if (history === null) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}>
        <span className="spinner" />
      </div>
    )
  }
  if (history.length === 0) {
    return (
      <EmptyState
        icon={Bell}
        title="Abhi koi reminder nahi khola"
        body="Jab aap kisi ko yaad dilayenge, woh record yahan dikhega."
      />
    )
  }

  const nameById = new Map(ledger.customers.map((c) => [c.id, c.name]))

  return (
    <>
      <div className="notice">
        <Alert />
        <span>
          Yeh record batata hai ki message <b>khola</b> kab gaya. Kya woh asli
          me bheja aur padha gaya, iska pata Bolkhata ko nahi chalta.
        </span>
      </div>
      <div className="card card-tight">
        {history.map((r) => (
          <button key={r.id} className="txn" onClick={() => onOpenCustomer(r.entityId)}>
            <span className="txn-icon payment" aria-hidden="true">
              {r.meta?.channel === CHANNELS.COPIED ? <Copy /> : <WhatsApp />}
            </span>
            <span className="txn-body">
              <span className="txn-title" style={{ display: 'block' }}>
                {nameById.get(r.entityId) || 'Grahak'}
              </span>
              <span className="txn-meta" style={{ display: 'block' }}>
                {relativeDay(r.at, lang)}, {clockTime(r.at)}
                {' · '}{r.meta?.channel === CHANNELS.COPIED ? 'copy kiya' : 'WhatsApp khola'}
                {r.meta?.days ? ` · ${r.meta.days} din purana tha` : ''}
              </span>
            </span>
            {r.meta?.amountPaise ? (
              <span className="txn-amt num owed">{formatPaise(r.meta.amountPaise)}</span>
            ) : null}
          </button>
        ))}
      </div>
    </>
  )
}
