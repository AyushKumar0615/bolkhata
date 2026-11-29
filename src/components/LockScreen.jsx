import { useState, useEffect, useCallback } from 'react'
import { verifyPin } from '../data/lock.js'
import { Lock } from './icons.jsx'

/**
 * PIN entry. A numeric keypad rather than the system keyboard, because the
 * owner is often holding something in the other hand and the system numpad
 * on Android is not guaranteed.
 */
export default function LockScreen ({ shopName, onUnlock }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [shake, setShake] = useState(false)
  const [waitUntil, setWaitUntil] = useState(0)
  const [now, setNow] = useState(Date.now())

  const throttled = waitUntil > now
  const secondsLeft = Math.ceil((waitUntil - now) / 1000)

  useEffect(() => {
    if (!throttled) return
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [throttled])

  const submit = useCallback(async (value) => {
    const result = await verifyPin(value)
    if (result.ok) { onUnlock(); return }
    setShake(true)
    setTimeout(() => setShake(false), 500)
    setPin('')
    if (result.reason === 'throttled' || result.retryInMs) {
      setWaitUntil(Date.now() + (result.retryInMs || 0))
      setNow(Date.now())
      setError('Too many wrong tries')
    } else {
      setError('Wrong PIN')
    }
  }, [onUnlock])

  const press = (digit) => {
    if (throttled) return
    setError('')
    const next = pin + digit
    if (next.length > 8) return
    setPin(next)
    // 4 is the common case; longer PINs use the tick key.
    if (next.length === 4) submit(next)
  }

  useEffect(() => {
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1))
      else if (e.key === 'Enter' && pin.length >= 4) submit(pin)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  return (
    <div className="lock">
      <div style={{ textAlign: 'center' }}>
        <div style={{
          width: 56, height: 56, borderRadius: 18, margin: '0 auto 16px',
          background: 'rgba(255,255,255,.14)', display: 'grid', placeItems: 'center'
        }}>
          <Lock style={{ width: 26, height: 26 }} />
        </div>
        <h1>{shopName || 'Bolkhata'}</h1>
        <p>Khata kholne ke liye PIN daaliye</p>
      </div>

      <div className={`pin-dots${shake ? ' shake' : ''}`} role="status" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
          <span key={i} className={`pin-dot${i < pin.length ? ' on' : ''}`} />
        ))}
      </div>

      <div className="lock-error" role="alert">
        {throttled ? `Wait ${secondsLeft}s` : error}
      </div>

      <div className="keypad">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
          <button key={d} className="key" onClick={() => press(String(d))} disabled={throttled}>{d}</button>
        ))}
        <button className="key wide" onClick={() => setPin((p) => p.slice(0, -1))} disabled={throttled}>Mitao</button>
        <button className="key" onClick={() => press('0')} disabled={throttled}>0</button>
        <button
          className="key wide"
          onClick={() => pin.length >= 4 && submit(pin)}
          disabled={throttled || pin.length < 4}
        >
          Kholo
        </button>
      </div>
    </div>
  )
}
