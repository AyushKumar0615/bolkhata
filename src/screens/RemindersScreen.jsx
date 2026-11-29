import { useState, useRef, useEffect } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor } from '../lib/display.js'
import { t, reminderMessage } from '../lib/i18n.js'
import { WhatsApp, Mic, Stop, Bell, Phone, Check } from '../components/icons.jsx'

/**
 * Reminders.
 *
 * Two product rules drive this screen:
 *  1. The message is polite and leaves the customer room. A rude reminder
 *     costs the shop a customer, which is worse than the debt.
 *  2. The customer hears it in *their* language, not the owner's.
 */
export default function RemindersScreen ({ lang, shop, overdue, onToast, onOpenCustomer }) {
  const [threshold, setThreshold] = useState(7)
  const shown = overdue.filter((c) => c.daysOverdue >= threshold)

  return (
    <div className="page">
      <div className="section">
        <div>
          <h2>{t(lang, 'tabYaad')}</h2>
          <div className="section-sub">
            {shown.length === 0
              ? 'Abhi kisi ko yaad dilane ki zarurat nahi'
              : `${shown.length} logon ka udhaar ${threshold}+ din purana`}
          </div>
        </div>
      </div>

      <div className="segment">
        {[7, 15, 30].map((d) => (
          <button
            key={d}
            aria-pressed={threshold === d}
            className={threshold === d ? 'payment' : ''}
            onClick={() => setThreshold(d)}
          >
            {d}+ din
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <div className="empty-mark"><Check /></div>
          <h3>Sab theek hai</h3>
          <p>{threshold} din se purana koi udhaar baaki nahi.</p>
        </div>
      ) : (
        shown.map((c) => (
          <ReminderCard
            key={c.id}
            lang={lang}
            shop={shop}
            customer={c}
            onToast={onToast}
            onOpenCustomer={onOpenCustomer}
          />
        ))
      )}
    </div>
  )
}

function ReminderCard ({ lang, shop, customer, onToast, onOpenCustomer }) {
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

  const message = reminderMessage(customer.lang || lang, {
    shopName: shop?.name || 'Bolkhata',
    customerName: customer.name,
    amount: Math.round(customer.balancePaise / 100),
    days: customer.daysOverdue
  })

  const openWhatsApp = () => {
    if (!customer.phone) return
    window.open(
      `https://wa.me/${customer.phone}?text=${encodeURIComponent(message)}`,
      '_blank', 'noopener'
    )
    onToast('WhatsApp khul gaya')
  }

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message)
      onToast('Message copy ho gaya')
    } catch (_) {
      onToast('Copy nahi hua — message select karke copy kijiye')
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
      onToast('Mic permission chahiye')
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

      <div
        style={{
          marginTop: 14, padding: '12px 14px', background: '#e8f6ea',
          borderRadius: '14px 14px 14px 4px', fontSize: 13.5, lineHeight: 1.55,
          color: '#16331b', whiteSpace: 'pre-wrap'
        }}
      >
        {message}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {customer.phone ? (
          <button className="btn btn-wa" onClick={openWhatsApp} style={{ flex: 1 }}>
            <WhatsApp /> {t(lang, 'sendWhatsApp')}
          </button>
        ) : (
          <button className="btn btn-outline" onClick={() => onOpenCustomer(customer.id)} style={{ flex: 1 }}>
            <Phone /> Number jodiye
          </button>
        )}
        <button className="btn btn-ghost" onClick={copyMessage} aria-label="Copy message">
          Copy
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
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <audio src={noteUrl} controls style={{ width: '100%', height: 38 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <a
              className="btn btn-ghost btn-sm"
              href={noteUrl}
              download={`bolkhata-${customer.name.replace(/\s+/g, '-')}.webm`}
            >
              Save
            </a>
            <span style={{ fontSize: 11.5, color: 'var(--ink-4)', flex: 1, minWidth: 160 }}>
              Voice note save hoti hai; WhatsApp me khud attach karni hogi —
              wa.me link audio nahi bhej sakta.
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
