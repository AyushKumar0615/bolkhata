import { useState, useMemo } from 'react'
import { toPaise, formatPaise, MoneyError } from '../data/money.js'
import { t } from '../lib/i18n.js'
import Sheet from './Sheet.jsx'
import { Check, Alert } from './icons.jsx'

/**
 * Typed entry.
 *
 * Voice is the point of the product, but a counter can be loud enough that
 * nothing works, and an app with no escape hatch gets abandoned the first
 * time it fails. The same validation runs here as on the voice path.
 */
export default function ManualSheet ({ lang, customers, presetCustomerId, presetType, onSave, onClose }) {
  const [customerId, setCustomerId] = useState(presetCustomerId || customers[0]?.id || '__new')
  const [newName, setNewName] = useState('')
  const [phone, setPhone] = useState('')
  const [type, setType] = useState(presetType || 'credit')
  const [amountText, setAmountText] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const isNew = customerId === '__new'
  const selected = customers.find((c) => c.id === customerId)

  const parsed = useMemo(() => {
    if (!amountText.trim()) return { paise: 0, error: null }
    try {
      return { paise: toPaise(amountText), error: null }
    } catch (err) {
      return { paise: 0, error: err instanceof MoneyError ? err.message : 'Amount theek nahi hai' }
    }
  }, [amountText])

  const valid = parsed.paise > 0 && !parsed.error && (isNew ? newName.trim() : customerId)

  const after = selected
    ? selected.balancePaise + (type === 'credit' ? parsed.paise : -parsed.paise)
    : (type === 'credit' ? parsed.paise : -parsed.paise)

  const submit = async () => {
    if (!valid) return
    setSaving(true)
    setError('')
    try {
      await onSave({
        customerId: isNew ? null : customerId,
        newName: newName.trim(),
        phone,
        type,
        amountPaise: parsed.paise,
        note: note.trim()
      })
    } catch (err) {
      setError(err.message || 'Save nahi hua')
      setSaving(false)
    }
  }

  return (
    <Sheet
      title={t(lang, 'addManually')}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} disabled={saving} style={{ flex: '0 0 100px' }}>
            Rehne dein
          </button>
          <button className="btn btn-confirm" onClick={submit} disabled={!valid || saving} style={{ flex: 1 }}>
            {saving ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Check />}
            Khate me likhiye
          </button>
        </>
      }
    >
      <div className="segment">
        <button className="credit" aria-pressed={type === 'credit'} onClick={() => setType('credit')}>
          {t(lang, 'credit')} +
        </button>
        <button className="payment" aria-pressed={type === 'payment'} onClick={() => setType('payment')}>
          {t(lang, 'payment')} −
        </button>
      </div>

      <div className="field">
        <label htmlFor="m-cust">Grahak</label>
        <select id="m-cust" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {c.balancePaise > 0 ? `${formatPaise(c.balancePaise)} baaki` : 'saaf'}
            </option>
          ))}
          <option value="__new">+ {t(lang, 'newCustomer')}</option>
        </select>
      </div>

      {isNew && (
        <>
          <div className="field">
            <label htmlFor="m-name">Naya naam</label>
            <input id="m-name" value={newName} autoFocus
              onChange={(e) => setNewName(e.target.value)} placeholder="Jaise: Ramesh ji" />
          </div>
          <div className="field">
            <label htmlFor="m-phone">WhatsApp number (optional)</label>
            <input id="m-phone" type="tel" inputMode="tel" value={phone}
              onChange={(e) => setPhone(e.target.value)} placeholder="919876543210" />
          </div>
        </>
      )}

      <div className="field">
        <label htmlFor="m-amt">Amount</label>
        <div className="amount-input">
          <span>₹</span>
          <input
            id="m-amt" type="number" inputMode="decimal" step="0.01" min="0"
            className="num" value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder="250"
            aria-invalid={!!parsed.error}
          />
        </div>
        {parsed.error && <span className="err">{parsed.error}</span>}
      </div>

      <div className="field">
        <label htmlFor="m-note">Note (optional)</label>
        <input id="m-note" value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Jaise: doodh, bread" />
      </div>

      {parsed.paise > 0 && (selected || isNew) && (
        <div className="notice info">
          <Check style={{ width: 16, height: 16 }} />
          <span>
            {isNew ? newName || 'Naya grahak' : selected.name} ke{' '}
            <b>{formatPaise(Math.abs(after))}</b>{' '}
            {after > 0 ? 'baaki rahenge' : after === 0 ? '— hisaab saaf' : 'advance rahenge'}
          </span>
        </div>
      )}

      {error && (
        <div className="notice danger" role="alert">
          <Alert /><span>{error}</span>
        </div>
      )}
    </Sheet>
  )
}
