import { formatPaise } from '../data/money.js'
import { initials, avatarColor } from '../lib/display.js'
import { t } from '../lib/i18n.js'
import { Check, X, Speaker, Alert, ArrowUp, ArrowDown } from './icons.jsx'
import Sheet from './Sheet.jsx'

/**
 * The confirmation gate. Nothing reaches the ledger until this is accepted.
 *
 * Everything the parser was unsure about is surfaced here as a flag the
 * owner can act on, rather than a silent guess. The resulting balance is
 * shown too — "₹250 credit" means little on its own, "Ramesh ji will owe
 * ₹400" is the number the owner actually checks against their memory.
 */
export default function ConfirmSheet ({
  lang, drafts, customers, transcript, saving, error,
  onChange, onConfirm, onCancel, onReplay
}) {
  const blocked = drafts.some((d) => !d.chosenCustomerId && !d.chosenName?.trim()) ||
    drafts.some((d) => !(d.chosenAmountPaise > 0))

  return (
    <Sheet
      title={t(lang, 'confirm')}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-outline" onClick={onCancel} disabled={saving} style={{ flex: '0 0 112px' }}>
            <X /> {t(lang, 'no')}
          </button>
          <button className="btn btn-confirm" onClick={onConfirm} disabled={blocked || saving} style={{ flex: 1 }}>
            {saving ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Check />}
            {saving ? 'Likh rahe hain…' : t(lang, 'yes')}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: -4 }}>
        <div style={{ flex: 1, fontSize: 13.5, color: 'var(--ink-3)', fontStyle: 'italic', minWidth: 0 }}>
          {transcript ? `"${transcript}"` : 'Entry check kijiye'}
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onReplay}>
          <Speaker /> Suno
        </button>
      </div>

      {error && (
        <div className="notice danger" role="alert">
          <Alert />
          <span>{error}</span>
        </div>
      )}

      {drafts.map((d) => (
        <DraftCard
          key={d.key}
          lang={lang}
          draft={d}
          customers={customers}
          onChange={(patch) => onChange(d.key, patch)}
        />
      ))}

      <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>
        Bol kar bhi keh sakte hain — "haan" ya "nahi"
      </p>
    </Sheet>
  )
}

function DraftCard ({ lang, draft, customers, onChange }) {
  const matched = customers.find((c) => c.id === draft.chosenCustomerId)
  const name = draft.chosenName || ''
  const display = matched?.name || name
  const amount = draft.chosenAmountPaise

  const currentBalance = matched ? matched.balancePaise : 0
  const afterBalance = currentBalance +
    (draft.chosenType === 'credit' ? amount : -amount)

  return (
    <div className="confirm">
      <div className="confirm-who">
        <div className="avatar" style={{ background: avatarColor(display || '?') }} aria-hidden="true">
          {initials(display || '?')}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="confirm-name">{display || 'Naam nahi mila'}</div>
          <div className="confirm-meta">
            {matched
              ? `Abhi ${formatPaise(Math.abs(currentBalance))} ${currentBalance > 0 ? 'baaki' : 'saaf'}`
              : name ? t(lang, 'newCustomer') : 'Kiske khate me likhna hai?'}
          </div>
        </div>
      </div>

      <div className={`confirm-amount ${draft.chosenType === 'credit' ? 'owed' : 'paid'}`}>
        {draft.chosenType === 'credit' ? '+' : '−'}{formatPaise(amount)}
      </div>

      <div className={`confirm-kind ${draft.chosenType}`}>
        {draft.chosenType === 'credit' ? <ArrowUp style={{ width: 13, height: 13 }} /> : <ArrowDown style={{ width: 13, height: 13 }} />}
        {draft.chosenType === 'credit' ? t(lang, 'credit') : t(lang, 'payment')}
      </div>

      {display && amount > 0 && (
        <div className="confirm-after">
          Iske baad <b>{display}</b> ke{' '}
          <b className={afterBalance > 0 ? 'owed' : 'paid'}>
            {formatPaise(Math.abs(afterBalance))}
          </b>{' '}
          {afterBalance > 0 ? 'baaki rahenge' : afterBalance === 0 ? '— hisaab saaf' : 'advance rahenge'}
        </div>
      )}

      {/* --- what the parser was unsure about --- */}

      {draft.needs.includes('duplicate_warning') && (
        <div className="notice" style={{ marginTop: 14 }}>
          <Alert />
          <span>
            Abhi thodi der pehle <b>{display}</b> ke naam itni hi entry likhi thi.
            Agar woh alag saudaa hai to theek, warna "nahi" dabaiye.
          </span>
        </div>
      )}

      {draft.needs.includes('direction') && (
        <div className="notice" style={{ marginTop: 14 }}>
          <Alert />
          <span>Udhaar hai ya jama, saaf nahi hua. Neeche se badal lijiye.</span>
        </div>
      )}

      {draft.needs.includes('new_customer') && !draft.chosenCustomerId && name && (
        <div className="notice" style={{ marginTop: 14 }}>
          <Alert />
          <span><b>{name}</b> khate me nahi hai. Save karne par naya khata ban jayega.</span>
        </div>
      )}

      {draft.needs.includes('ambiguous_name') && draft.candidates.length > 0 && (
        <>
          <div className="notice" style={{ marginTop: 14 }}>
            <Alert />
            <span>Do naam milte-julte hain. Kaun hai?</span>
          </div>
          <div className="choices">
            {draft.candidates.map((c) => (
              <button
                key={c.id}
                className="choice"
                aria-pressed={draft.chosenCustomerId === c.id}
                onClick={() => onChange({ chosenCustomerId: c.id, chosenName: c.name })}
              >
                {c.name}
              </button>
            ))}
            {name && (
              <button
                className="choice"
                aria-pressed={!draft.chosenCustomerId}
                onClick={() => onChange({ chosenCustomerId: null, chosenName: name })}
              >
                + {name}
              </button>
            )}
          </div>
        </>
      )}

      {/* --- always correctable --- */}

      <div className="segment" style={{ marginTop: 16 }}>
        <button
          className="credit" aria-pressed={draft.chosenType === 'credit'}
          onClick={() => onChange({ chosenType: 'credit' })}
        >
          {t(lang, 'credit')} +
        </button>
        <button
          className="payment" aria-pressed={draft.chosenType === 'payment'}
          onClick={() => onChange({ chosenType: 'payment' })}
        >
          {t(lang, 'payment')} −
        </button>
      </div>

      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor={`amt-${draft.key}`}>{t(lang, 'amount')}</label>
        <div className="amount-input">
          <span>₹</span>
          <input
            id={`amt-${draft.key}`}
            type="number" inputMode="decimal" step="0.01" min="0"
            className="num"
            value={draft.amountText}
            onChange={(e) => onChange({ amountText: e.target.value })}
          />
        </div>
      </div>

      {!draft.chosenCustomerId && (
        <div className="field" style={{ marginTop: 10 }}>
          <label htmlFor={`name-${draft.key}`}>Grahak ka naam</label>
          <input
            id={`name-${draft.key}`}
            value={name}
            placeholder="Naam likhiye"
            onChange={(e) => onChange({ chosenName: e.target.value })}
            list={`list-${draft.key}`}
          />
          <datalist id={`list-${draft.key}`}>
            {customers.map((c) => <option key={c.id} value={c.name} />)}
          </datalist>
        </div>
      )}

      {draft.chosenCustomerId && (
        <button
          className="btn btn-ghost btn-sm"
          style={{ marginTop: 12 }}
          onClick={() => onChange({ chosenCustomerId: null })}
        >
          Koi aur grahak?
        </button>
      )}
    </div>
  )
}
