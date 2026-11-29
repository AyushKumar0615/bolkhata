import { useState } from 'react'
import { LANGUAGES } from '../lib/speech.js'
import { Mic } from './icons.jsx'

/**
 * First run. Two fields and a language, then straight to the mic — a
 * shopkeeper evaluating this between customers will not sit through a tour.
 */
export default function Onboarding ({ onCreate, legacyFound }) {
  const [shopName, setShopName] = useState('')
  const [ownerName, setOwnerName] = useState('')
  const [lang, setLang] = useState('hi-IN')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    if (!shopName.trim()) { setError('Dukaan ka naam likhiye'); return }
    setBusy(true)
    setError('')
    try {
      await onCreate({ name: shopName.trim(), ownerName: ownerName.trim(), lang })
    } catch (err) {
      setError(err.message || 'Kuch galat ho gaya')
      setBusy(false)
    }
  }

  return (
    <div className="app">
      <div className="scroll" style={{ paddingBottom: 24 }}>
        <div className="page" style={{ paddingTop: 40, gap: 24 }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{
              width: 64, height: 64, borderRadius: 20, margin: '0 auto 16px',
              background: 'linear-gradient(145deg, #e8590c, #c2410c)',
              color: '#fff', display: 'grid', placeItems: 'center'
            }}>
              <Mic style={{ width: 30, height: 30 }} />
            </div>
            <h1 style={{ fontSize: 26 }}>बोलखाता</h1>
            <p style={{ color: 'var(--ink-3)', fontSize: 14.5, marginTop: 6 }}>
              Bol kar udhaar likhiye. Notebook se tez.
            </p>
          </div>

          {legacyFound && (
            <div className="notice info">
              <span>
                Purane Bolkhata ka data mila. Dukaan banate hi woh apne aap
                naye khate me aa jayega.
              </span>
            </div>
          )}

          <form className="card card-pad" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="field">
              <label htmlFor="shop">Dukaan ka naam</label>
              <input
                id="shop" value={shopName} autoFocus
                onChange={(e) => setShopName(e.target.value)}
                placeholder="Sharma General Store"
                aria-invalid={!!error}
              />
            </div>
            <div className="field">
              <label htmlFor="owner">Aapka naam</label>
              <input
                id="owner" value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="field">
              <label>Bolne ki bhasha</label>
              <div className="segment" style={{ flexWrap: 'wrap' }}>
                {LANGUAGES.map((l) => (
                  <button
                    type="button" key={l.code}
                    aria-pressed={lang === l.code}
                    className={lang === l.code ? 'payment' : ''}
                    onClick={() => setLang(l.code)}
                    style={{ flex: '1 1 40%' }}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <div className="hint">Baad me badal sakte hain.</div>
            </div>

            {error && <div className="field"><span className="err">{error}</span></div>}

            <button className="btn btn-primary block" type="submit" disabled={busy}>
              {busy ? 'Ban raha hai…' : 'Khata shuru kijiye'}
            </button>
          </form>

          <p style={{ fontSize: 12, color: 'var(--ink-4)', textAlign: 'center', lineHeight: 1.6, margin: 0 }}>
            Saara data sirf is phone me rehta hai. Koi server nahi, koi account nahi.
          </p>
        </div>
      </div>
    </div>
  )
}
