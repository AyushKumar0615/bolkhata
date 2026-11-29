import { useState } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, relativeDay, clockTime, groupByDay } from '../lib/display.js'
import { t, spokenBalance } from '../lib/i18n.js'
import Sheet from './Sheet.jsx'
import { Speaker, ArrowUp, ArrowDown, Undo, Edit, Check, Alert, WhatsApp } from './icons.jsx'

/**
 * One customer's full ledger.
 *
 * Reversed entries stay visible, struck through, with the reversal next to
 * them. An owner arguing about an amount needs to see what happened, not a
 * tidied-up history.
 */
export default function CustomerSheet ({ lang, customer, shop, onClose, onSpeak, onReverse, onEdit, onAddEntry }) {
  const [editing, setEditing] = useState(false)
  const [confirmReverse, setConfirmReverse] = useState(null)

  if (!customer) return null

  const groups = groupByDay(customer.transactions, lang)

  return (
    <Sheet
      title={customer.name}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={() => onAddEntry(customer.id)} style={{ flex: 1 }}>
            Nayi entry
          </button>
          {customer.phone && customer.balancePaise > 0 && (
            <button
              className="btn btn-wa"
              style={{ flex: '0 0 auto' }}
              onClick={() => window.open(`https://wa.me/${customer.phone}`, '_blank', 'noopener')}
              aria-label="Open WhatsApp"
            >
              <WhatsApp />
            </button>
          )}
        </>
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
        <div className="avatar lg" style={{ background: avatarColor(customer.name) }} aria-hidden="true">
          {initials(customer.name)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 19, fontWeight: 800 }}>{customer.name}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
            {customer.phone ? `+${customer.phone}` : 'Number nahi hai'}
            {' · '}{customer.transactionCount} entries
          </div>
        </div>
        <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit customer">
          <Edit />
        </button>
      </div>

      <div className="card card-pad">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.06em' }}>
              {customer.balancePaise > 0 ? t(lang, 'owes') : t(lang, 'settled')}
            </div>
            <div
              className="num"
              style={{
                fontSize: 36, fontWeight: 800, letterSpacing: '-.035em', marginTop: 4,
                color: customer.balancePaise > 0 ? 'var(--owed)' : 'var(--paid)'
              }}
            >
              {formatPaise(Math.abs(customer.balancePaise))}
            </div>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => onSpeak(spokenBalance(lang, customer.name, Math.round(customer.balancePaise / 100)))}
          >
            <Speaker /> Suno
          </button>
        </div>
        {customer.balancePaise > 0 && customer.daysOverdue > 0 && (
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10 }}>
            Sabse purana bina-chukta udhaar {customer.daysOverdue} din purana hai
          </div>
        )}
      </div>

      <div className="section" style={{ padding: 0 }}>
        <h2 style={{ fontSize: 15 }}>Poora hisaab</h2>
      </div>

      {groups.length === 0 ? (
        <div className="empty"><p>Koi entry nahi.</p></div>
      ) : (
        groups.map((g) => (
          <div key={g.dayStart}>
            <div className="list-group-label">{g.label}</div>
            <div className="card card-pad" style={{ paddingTop: 2, paddingBottom: 2 }}>
              {g.items.map((txn) => (
                <div className={`txn${txn.reversedBy ? ' reversed' : ''}`} key={txn.id}>
                  <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                    {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                  </span>
                  <span className="txn-body">
                    <span className="txn-title" style={{ display: 'block' }}>
                      {txn.type === 'credit' ? t(lang, 'credit') : t(lang, 'payment')}
                      {txn.note && <span style={{ color: 'var(--ink-3)', fontWeight: 500 }}> · {txn.note}</span>}
                    </span>
                    <span className="txn-meta" style={{ display: 'block' }}>
                      {clockTime(txn.at)}
                      {txn.source === 'voice' && ' · 🎙'}
                      {txn.source === 'demo' && ' · demo'}
                      {txn.reversalOf && ' · yeh wapsi hai'}
                      {txn.reversedBy && ' · wapas li gayi'}
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`txn-amt num ${txn.type === 'credit' ? 'owed' : 'paid'}`}>
                      {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
                    </span>
                    {!txn.reversedBy && !txn.reversalOf && (
                      <button
                        className="icon-btn"
                        style={{ width: 34, height: 34 }}
                        onClick={() => setConfirmReverse(txn)}
                        aria-label="Reverse this entry"
                      >
                        <Undo style={{ width: 16, height: 16 }} />
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))
      )}

      {confirmReverse && (
        <ReverseConfirm
          lang={lang}
          txn={confirmReverse}
          customer={customer}
          onCancel={() => setConfirmReverse(null)}
          onConfirm={(reason) => { onReverse(confirmReverse, reason); setConfirmReverse(null) }}
        />
      )}

      {editing && (
        <EditCustomer
          customer={customer}
          onClose={() => setEditing(false)}
          onSave={(patch) => { onEdit(customer.id, patch); setEditing(false) }}
        />
      )}
    </Sheet>
  )
}

function ReverseConfirm ({ lang, txn, customer, onCancel, onConfirm }) {
  const [reason, setReason] = useState('')
  const after = customer.balancePaise + (txn.type === 'credit' ? -txn.amountPaise : txn.amountPaise)

  return (
    <Sheet
      title="Entry wapas lein?"
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-outline" onClick={onCancel} style={{ flex: '0 0 100px' }}>Rehne dein</button>
          <button className="btn btn-danger" onClick={() => onConfirm(reason)} style={{ flex: 1 }}>
            <Undo /> Wapas lein
          </button>
        </>
      }
    >
      <div className="notice info">
        <Alert />
        <span>
          Entry mitegi nahi. Uske barabar ulti entry jud jayegi, aur dono
          hisaab me dikhengi — taaki record poora rahe.
        </span>
      </div>

      <div className="card card-pad">
        <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>
          {txn.type === 'credit' ? t(lang, 'credit') : t(lang, 'payment')} · {customer.name}
        </div>
        <div className={`num ${txn.type === 'credit' ? 'owed' : 'paid'}`}
          style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>
          {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
        </div>
        <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 10 }}>
          Iske baad baaki: <b className={after > 0 ? 'owed' : 'paid'}>{formatPaise(Math.abs(after))}</b>
        </div>
      </div>

      <div className="field">
        <label htmlFor="rsn">Wajah (optional)</label>
        <input id="rsn" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Jaise: galat grahak" />
      </div>
    </Sheet>
  )
}

function EditCustomer ({ customer, onClose, onSave }) {
  const [name, setName] = useState(customer.name)
  const [phone, setPhone] = useState(customer.phone || '')
  const [error, setError] = useState('')

  return (
    <Sheet
      title="Grahak ki jaankari"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 100px' }}>Rehne dein</button>
          <button
            className="btn btn-primary" style={{ flex: 1 }}
            onClick={() => {
              if (!name.trim()) { setError('Naam chahiye'); return }
              onSave({ name: name.trim(), phone })
            }}
          >
            <Check /> Save
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="cname">Naam</label>
        <input id="cname" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cphone">WhatsApp number</label>
        <input
          id="cphone" type="tel" inputMode="tel" value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="919876543210"
        />
        <span className="hint">Country code ke saath, bina + ke. Reminder bhejne ke liye.</span>
      </div>
      {error && <span className="err">{error}</span>}
    </Sheet>
  )
}
