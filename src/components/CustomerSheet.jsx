import { useState, useMemo } from 'react'
import { formatPaise } from '../data/money.js'
import { initials, avatarColor, clockTime, groupByDay, relativeDay } from '../lib/display.js'
import { t, spokenBalance } from '../lib/i18n.js'
import { SplitBar } from './ui.jsx'
import Sheet from './Sheet.jsx'
import {
  Speaker, ArrowUp, ArrowDown, Undo, Edit, Check, Alert, WhatsApp, History, Plus
} from './icons.jsx'

/**
 * One customer's full profile.
 *
 * Reversed entries stay visible, struck through, with their reversal beside
 * them. An owner arguing about an amount needs to see what happened, not a
 * tidied-up history.
 */
export default function CustomerSheet ({
  lang, customer, shop, onClose, onSpeak, onReverse, onEdit, onAddEntry
}) {
  const [editing, setEditing] = useState(false)
  const [confirmReverse, setConfirmReverse] = useState(null)

  const totals = useMemo(() => {
    if (!customer) return { credit: 0, payment: 0, reversals: 0 }
    let credit = 0
    let payment = 0
    let reversals = 0
    for (const txn of customer.transactions) {
      if (txn.reversalOf) reversals++
      if (txn.type === 'credit') credit += txn.amountPaise
      else payment += txn.amountPaise
    }
    return { credit, payment, reversals }
  }, [customer])

  if (!customer) return null

  const groups = groupByDay(customer.transactions, lang)

  return (
    <Sheet
      title={customer.name}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={() => onAddEntry(customer.id, 'credit')} style={{ flex: 1 }}>
            <ArrowUp /> Udhaar
          </button>
          <button className="btn btn-confirm" onClick={() => onAddEntry(customer.id, 'payment')} style={{ flex: 1 }}>
            <ArrowDown /> Jama
          </button>
        </>
      }
    >
      {/* identity */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 13 }}>
        <div className="avatar lg" style={{ background: avatarColor(customer.name) }} aria-hidden="true">
          {initials(customer.name)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 19, fontWeight: 700, letterSpacing: '-.02em' }}>{customer.name}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>
            {customer.phone ? `+${customer.phone}` : 'Number nahi hai'}
            {' · '}{customer.transactionCount} entries
          </div>
        </div>
        {customer.phone && (
          <button
            className="icon-btn"
            onClick={() => window.open(`https://wa.me/${customer.phone}`, '_blank', 'noopener')}
            aria-label="Open WhatsApp"
            style={{ color: '#1DA851' }}
          >
            <WhatsApp />
          </button>
        )}
        <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Edit customer">
          <Edit />
        </button>
      </div>

      {/* balance */}
      <div className="card card-pad">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div className="section-eyebrow">
              {customer.balancePaise > 0 ? t(lang, 'owes') : t(lang, 'settled')}
            </div>
            <div
              className="num"
              style={{
                fontSize: 38, fontWeight: 700, letterSpacing: '-.04em', marginTop: 2,
                color: customer.balancePaise > 0 ? 'var(--debt)' : 'var(--paid)'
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
            Sabse purana bina-chukta udhaar <b>{customer.daysOverdue} din</b> purana hai
          </div>
        )}

        {/* lifetime credit vs repayment */}
        {(totals.credit > 0 || totals.payment > 0) && (
          <div style={{ marginTop: 16 }}>
            <SplitBar givenPaise={totals.credit} collectedPaise={totals.payment} />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 9, gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>Kul udhaar diya</div>
                <div className="num owed" style={{ fontSize: 15.5, fontWeight: 700 }}>
                  {formatPaise(totals.credit)}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>Kul jama hua</div>
                <div className="num paid" style={{ fontSize: 15.5, fontWeight: 700 }}>
                  {formatPaise(totals.payment)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {totals.reversals > 0 && (
        <div className="notice info">
          <History />
          <span>
            Is khate me <b>{totals.reversals}</b> {totals.reversals === 1 ? 'entry' : 'entries'} wapas
            li gayi hain. Neeche dono — asli aur wapsi — dikhti hain.
          </span>
        </div>
      )}

      <div className="section">
        <h2 style={{ fontSize: 15.5 }}>Poora hisaab</h2>
        <span className="section-sub">{customer.transactionCount} entries</span>
      </div>

      {groups.length === 0 ? (
        <div className="empty" style={{ padding: 28 }}>
          <p style={{ margin: 0 }}>Koi entry nahi.</p>
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.dayStart}>
            <div className="list-group-label">{g.label}</div>
            <div className="card card-tight">
              {g.items.map((txn) => (
                <div className={`txn${txn.reversedBy ? ' reversed' : ''}`} key={txn.id}>
                  <span className={`txn-icon ${txn.type}`} aria-hidden="true">
                    {txn.type === 'credit' ? <ArrowUp /> : <ArrowDown />}
                  </span>
                  <span className="txn-body">
                    <span className="txn-title" style={{ display: 'block' }}>
                      {txn.reversalOf
                        ? 'Wapsi'
                        : txn.type === 'credit' ? t(lang, 'credit') : t(lang, 'payment')}
                      {txn.note && <span style={{ color: 'var(--ink-4)', fontWeight: 500 }}> · {txn.note}</span>}
                    </span>
                    <span className="txn-meta" style={{ display: 'block' }}>
                      {clockTime(txn.at)}
                      {txn.source === 'voice' && ' · bol kar'}
                      {txn.source === 'demo' && ' · demo'}
                      {txn.reversedBy && ' · wapas li gayi'}
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span className={`txn-amt num ${txn.type === 'credit' ? 'owed' : 'paid'}`}>
                      {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
                    </span>
                    {!txn.reversedBy && !txn.reversalOf && (
                      <button
                        className="icon-btn sm"
                        onClick={() => setConfirmReverse(txn)}
                        aria-label="Reverse this entry"
                      >
                        <Undo />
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
          <button className="btn btn-outline" onClick={onCancel} style={{ flex: '0 0 110px' }}>Rehne dein</button>
          <button className="btn btn-danger" onClick={() => onConfirm(reason)} style={{ flex: 1 }}>
            <Undo /> Wapas lein
          </button>
        </>
      }
    >
      <div className="notice info">
        <Alert />
        <span>
          Entry mitegi nahi. Uske barabar ulti entry jud jayegi, aur dono hisaab
          me dikhengi — taaki record poora rahe.
        </span>
      </div>

      <div className="card card-pad">
        <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>
          {txn.type === 'credit' ? t(lang, 'credit') : t(lang, 'payment')} · {customer.name}
          {' · '}{relativeDay(txn.at, lang)}
        </div>
        <div
          className={`num ${txn.type === 'credit' ? 'owed' : 'paid'}`}
          style={{ fontSize: 30, fontWeight: 700, marginTop: 5, letterSpacing: '-.03em' }}
        >
          {txn.type === 'credit' ? '+' : '−'}{formatPaise(txn.amountPaise)}
        </div>
        <div className="confirm-after">
          Iske baad baaki:{' '}
          <b className={after > 0 ? 'owed' : 'paid'}>{formatPaise(Math.abs(after))}</b>
        </div>
      </div>

      <div className="field">
        <label htmlFor="rsn">Wajah (optional)</label>
        <input
          id="rsn" value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Jaise: galat grahak"
        />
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
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 110px' }}>Rehne dein</button>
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
