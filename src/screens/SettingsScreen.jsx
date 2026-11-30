import { useState, useEffect, useRef } from 'react'
import { LANGUAGES, ttsSupported, sttSupported } from '../lib/speech.js'
import { t } from '../lib/i18n.js'
import {
  exportBackup, backupToBlob, backupFilename, restoreBackup, transactionsToCsv
} from '../data/backup.js'
import { isLockSet, setPin, removePin, validatePin, lockSupported } from '../data/lock.js'
import { loadDemoData } from '../data/demoData.js'
import * as repo from '../data/repository.js'
import { clockTime, shortDate } from '../lib/display.js'
import { formatPaise } from '../data/money.js'
import { readVoicePrefs, writeVoicePrefs, getVoicePrefs } from '../lib/voicePrefs.js'
import Sheet from '../components/Sheet.jsx'
import SyncSheet from '../components/SyncSheet.jsx'
import { loadConfig as loadSyncConfig } from '../sync/engine.js'
import { EmptyState } from '../components/ui.jsx'
import {
  Download, Upload, Lock, Shield, User, FileText, Alert, Check, Info,
  Speaker, Mic, Globe, History, Cloud
} from '../components/icons.jsx'

// Re-exported so nothing that already imported it from here breaks; the
// implementation moved to lib/voicePrefs.js so App.jsx can read the prefs
// without pulling this screen into the first chunk.
export { getVoicePrefs }

/** Just the host, so a long deployment URL does not overflow the row. */
function hostOf (url) {
  try { return new URL(url).host } catch { return url }
}

export default function SettingsScreen ({ lang, ledger, onLang, onToast }) {
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState('')
  const [sheet, setSheet] = useState(null)
  const [prefs, setPrefs] = useState(readVoicePrefs)
  const [sync, setSync] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => { isLockSet().then(setLocked) }, [sheet])

  // Re-read when the sync sheet closes, so the row below reflects what was
  // actually saved rather than what was attempted.
  useEffect(() => { loadSyncConfig().then(setSync) }, [sheet])

  const syncLabel = !sync
    ? 'Dekh rahe hain…'
    : sync.enabled && sync.url
      ? `Chalu · ${hostOf(sync.url)}`
      : 'Band hai — khata sirf is phone me hai'

  const savePrefs = (next) => {
    setPrefs(next)
    writeVoicePrefs(next)
  }

  const hasDemo = ledger.transactions.some((t) => t.source === 'demo')
  const outstanding = ledger.totalOutstandingPaise()

  const download = (blob, filename) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const doExport = async () => {
    setBusy('export')
    try {
      const backup = await exportBackup(ledger.shop.id)
      download(backupToBlob(backup), backupFilename(ledger.shop))
      onToast(`${backup.counts.transactions} entries export ho gayi`, null, 'good')
    } catch (err) {
      onToast(err.message || 'Export fail ho gaya', null, 'danger')
    }
    setBusy('')
  }

  const doCsv = () => {
    const csv = transactionsToCsv(ledger.transactions, ledger.customers)
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      backupFilename(ledger.shop).replace('.json', '.csv'))
    onToast('CSV download ho gayi', null, 'good')
  }

  const doImport = async (file) => {
    if (!file) return
    setBusy('import')
    try {
      const data = JSON.parse(await file.text())
      const result = await restoreBackup(data, { shopId: ledger.shop.id })
      await ledger.load()
      onToast(
        `${result.added.transactions} nayi entries aayi, ${result.skipped.transactions} pehle se thi`,
        null, 'good'
      )
    } catch (err) {
      onToast(err.message || 'Restore fail ho gaya', null, 'danger')
    }
    setBusy('')
    if (fileRef.current) fileRef.current.value = ''
  }

  const doDemo = async () => {
    setBusy('demo')
    try {
      const r = await loadDemoData(ledger)
      onToast(`${r.customers} demo grahak aur ${r.transactions} entries aa gayi`, null, 'good')
    } catch (err) {
      onToast(err.message || 'Demo data load nahi hua', null, 'danger')
    }
    setBusy('')
  }

  const Row = ({ icon: Icon, tint, title, sub, onClick, right, disabled }) => (
    <button className="setting-row" onClick={onClick} disabled={disabled}>
      <span className="avatar sm" style={{ background: tint }} aria-hidden="true">
        <Icon style={{ width: 15, height: 15 }} />
      </span>
      <span className="setting-body">
        <span className="setting-title">{title}</span>
        {sub && <span className="setting-sub">{sub}</span>}
      </span>
      {right ?? <span className="setting-chev">›</span>}
    </button>
  )

  return (
    <div className="page">
      {/* shop */}
      <div className="card">
        <Row
          icon={User} tint="var(--forest-700)"
          title={ledger.shop?.name}
          sub={`${ledger.customers.length} grahak · ${ledger.transactions.length} entries · ${formatPaise(outstanding)} baaki`}
          onClick={() => setSheet('shop')}
        />
      </div>

      {/* language */}
      <div>
        <div className="list-group-label">{t(lang, 'secLanguage')}</div>
        <div className="card card-pad">
          <div className="segment" style={{ flexWrap: 'wrap' }}>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                aria-pressed={lang === l.code}
                onClick={() => onLang(l.code)}
                style={{ flex: '1 1 40%' }}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 11, lineHeight: 1.5 }}>
            Yeh bhasha aapke bolne aur app ke likhne, dono ke liye hai. Har
            grahak ko reminder unki apni bhasha me jata hai.
          </div>
        </div>
      </div>

      {/* voice */}
      <div>
        <div className="list-group-label">{t(lang, 'secVoice')}</div>
        <div className="card">
          <div className="setting-row">
            <span className="avatar sm" style={{ background: 'var(--forest-600)' }} aria-hidden="true">
              <Speaker style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Bol kar dohraana</span>
              <span className="setting-sub">Entry save se pehle sunaai jaye</span>
            </span>
            <button
              className="switch" role="switch"
              aria-checked={prefs.readBack}
              aria-label="Read back entries aloud"
              onClick={() => savePrefs({ ...prefs, readBack: !prefs.readBack })}
              disabled={!ttsSupported}
            />
          </div>
          <div className="setting-row">
            <span className="avatar sm" style={{ background: 'var(--forest-600)' }} aria-hidden="true">
              <Mic style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Haan/nahi bol kar confirm</span>
              <span className="setting-sub">
                Sirf tab jab sab saaf ho. Naam par shak ho to hamesha screen poochhegi.
              </span>
            </span>
            <button
              className="switch" role="switch"
              aria-checked={prefs.handsFree}
              aria-label="Hands-free confirmation"
              onClick={() => savePrefs({ ...prefs, handsFree: !prefs.handsFree })}
              disabled={!sttSupported}
            />
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 8, lineHeight: 1.55 }}>
          Sunna {sttSupported ? 'chalu hai' : 'is browser me nahi chalta'} ·
          Bolna {ttsSupported ? 'chalu hai' : 'is browser me nahi chalta'}
        </div>
      </div>

      {/* security */}
      <div>
        <div className="list-group-label">{t(lang, 'secSecurity')}</div>
        <div className="card">
          <Row
            icon={Lock}
            tint={locked ? 'var(--emerald-600)' : 'var(--ink-4)'}
            title="PIN lock"
            sub={!lockSupported ? 'Is browser me nahi chalta' : locked ? 'Chalu hai' : 'Band hai'}
            onClick={() => setSheet('pin')}
            disabled={!lockSupported}
          />
          <Row
            icon={Shield} tint="var(--char-600)"
            title="Audit log"
            sub="Har badlav ka record — mitaya nahi ja sakta"
            onClick={() => setSheet('audit')}
          />
        </div>
        <div className="notice info" style={{ marginTop: 10 }}>
          <Info />
          <span>
            PIN app ko lock karta hai, data ko encrypt nahi karta. Phone ke
            developer tools se khata phir bhi padha ja sakta hai.
          </span>
        </div>
      </div>

      {/* data */}
      <div>
        <div className="list-group-label">{t(lang, 'secData')}</div>
        <div className="card">
          <Row
            icon={Download} tint="var(--forest-700)"
            title="Backup banaiye"
            sub="Poora khata ek JSON file me"
            onClick={doExport} disabled={busy === 'export'}
            right={<span className="setting-chev">›</span>}
          />
          <Row
            icon={FileText} tint="var(--emerald-600)"
            title="CSV nikaliye"
            sub="Excel ya accountant ke liye"
            onClick={doCsv}
          />
          <Row
            icon={Upload} tint="var(--amber-500)"
            title="Backup se wapas laiye"
            sub="Jo entries pehle se hain woh dobara nahi aayengi"
            onClick={() => fileRef.current?.click()} disabled={busy === 'import'}
          />
          <input
            ref={fileRef} type="file" accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => doImport(e.target.files?.[0])}
          />
          <Row
            icon={Cloud} tint="var(--char-600)"
            title="Server sync"
            sub={syncLabel}
            onClick={() => setSheet('sync')}
          />
        </div>
        <div className="notice" style={{ marginTop: 10 }}>
          <Alert />
          <span>
            Khata sirf is phone me hai. Phone kho gaya to khata bhi chala jayega —
            hafte me ek baar backup zaroor banaiye.
          </span>
        </div>
      </div>

      {/* demo */}
      <div>
        <div className="list-group-label">{t(lang, 'secDemo')}</div>
        <div className="card">
          <Row
            icon={Info} tint="var(--amber-500)"
            title="Demo data load kijiye"
            sub={hasDemo
              ? 'Pehle se load hai — dobara daalne par aur jud jayega'
              : '6 namune ke grahak, dikhane ke liye'}
            onClick={doDemo} disabled={busy === 'demo'}
          />
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-4)', marginTop: 8, lineHeight: 1.55 }}>
          Demo entries par "demo" ka nishaan lagta hai, taaki asli hisaab se alag
          dikhein. Ye apne aap kabhi load nahi hoti.
        </div>
      </div>

      {/* about */}
      <div>
        <div className="list-group-label">{t(lang, 'secAbout')}</div>
        <div className="card">
          <Row
            icon={Globe} tint="var(--char-600)"
            title="Bolkhata 4.0"
            sub="Voice-first udhaar khata · Saara data is phone me"
            right={<span />}
          />
          <Row
            icon={History} tint="var(--char-600)"
            title="Kaise kaam karta hai"
            sub="Offline-first · Server sync sirf aap chalu karein to"
            onClick={() => setSheet('about')}
          />
        </div>
      </div>

      <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-4)', padding: '4px 0 8px', lineHeight: 1.6 }}>
        बोलखाता · Bolkhata<br />
        Bharat ki chhoti dukaanon ke liye
      </div>

      {sheet === 'pin' && <PinSheet locked={locked} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'audit' && <AuditSheet ledger={ledger} onClose={() => setSheet(null)} />}
      {sheet === 'sync' && <SyncSheet ledger={ledger} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'shop' && <ShopSheet lang={lang} ledger={ledger} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'about' && <AboutSheet onClose={() => setSheet(null)} />}
    </div>
  )
}

/* ------------------------------------------------------------------ */

function PinSheet ({ locked, onClose, onToast }) {
  const [pin, setPinValue] = useState('')
  const [confirm, setConfirm] = useState('')
  const [current, setCurrent] = useState('')
  const [error, setError] = useState('')

  const save = async () => {
    setError('')
    if (locked) {
      try {
        await removePin(current)
        onToast('PIN hata diya')
        onClose()
      } catch (err) { setError(err.message) }
      return
    }
    const problem = validatePin(pin)
    if (problem) { setError(problem); return }
    if (pin !== confirm) { setError('Dono PIN alag hain'); return }
    try {
      await setPin(pin)
      onToast('PIN lag gaya', null, 'good')
      onClose()
    } catch (err) { setError(err.message) }
  }

  return (
    <Sheet
      title={locked ? 'PIN hataiye' : 'PIN lagaiye'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 110px' }}>Rehne dein</button>
          <button className="btn btn-primary" onClick={save} style={{ flex: 1 }}>
            {locked ? 'PIN hataiye' : 'PIN lagaiye'}
          </button>
        </>
      }
    >
      {locked ? (
        <div className="field">
          <label htmlFor="cur">Abhi ka PIN</label>
          <input id="cur" type="password" inputMode="numeric" value={current}
            onChange={(e) => setCurrent(e.target.value.replace(/\D/g, ''))} maxLength={8} />
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor="p1">Naya PIN (4–8 ank)</label>
            <input id="p1" type="password" inputMode="numeric" value={pin}
              onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ''))} maxLength={8} autoFocus />
            <span className="hint">1111 ya 1234 jaise aasan PIN nahi chalenge.</span>
          </div>
          <div className="field">
            <label htmlFor="p2">Dobara likhiye</label>
            <input id="p2" type="password" inputMode="numeric" value={confirm}
              onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} maxLength={8} />
          </div>
          <div className="notice">
            <Alert />
            <span>PIN bhool gaye to khata kholne ka koi doosra raasta nahi. Backup pehle bana lijiye.</span>
          </div>
        </>
      )}
      {error && <span className="err">{error}</span>}
    </Sheet>
  )
}

function AuditSheet ({ ledger, onClose }) {
  const [rows, setRows] = useState(null)
  useEffect(() => { repo.listAudit(ledger.shop.id, 300).then(setRows) }, [ledger.shop.id])

  const label = {
    'shop.created': 'Dukaan bani',
    'shop.updated': 'Dukaan ki jaankari badli',
    'customer.created': 'Naya grahak',
    'customer.updated': 'Grahak ki jaankari badli',
    'transaction.recorded': 'Entry likhi',
    'transaction.reversed': 'Entry wapas li',
    'reminder.opened': 'Reminder khola',
    'backup.restored': 'Backup se wapas laaye',
    'migration.v1_imported': 'Purana khata import hua'
  }

  return (
    <Sheet title="Audit log" onClose={onClose}>
      <div className="notice info">
        <Info />
        <span>Har badlav ka record. Isme se kuch mitaya nahi ja sakta.</span>
      </div>
      {!rows ? (
        <div style={{ display: 'grid', placeItems: 'center', padding: 36 }}><span className="spinner" /></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Shield} title="Abhi koi record nahi" />
      ) : (
        <div className="card card-tight">
          {rows.map((r) => (
            <div className="txn" key={r.id}>
              <span className="txn-body">
                <span className="txn-title" style={{ display: 'block' }}>
                  {label[r.action] || r.action}
                </span>
                <span className="txn-meta" style={{ display: 'block' }}>
                  {shortDate(r.at)}, {clockTime(r.at)}
                  {r.meta?.reason ? ` · ${r.meta.reason}` : ''}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </Sheet>
  )
}

function ShopSheet ({ lang, ledger, onClose, onToast }) {
  const [name, setName] = useState(ledger.shop?.name || '')
  const [owner, setOwner] = useState(ledger.shop?.ownerName || '')
  const [error, setError] = useState('')

  const save = async () => {
    if (!name.trim()) { setError('Dukaan ka naam chahiye'); return }
    try {
      await ledger.updateShop({ name: name.trim(), ownerName: owner.trim() })
      onToast('Save ho gaya', null, 'good')
      onClose()
    } catch (err) { setError(err.message) }
  }

  return (
    <Sheet
      title="Dukaan ki jaankari"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 110px' }}>Rehne dein</button>
          <button className="btn btn-primary" onClick={save} style={{ flex: 1 }}><Check /> {t(lang, 'save')}</button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="sname">Dukaan ka naam</label>
        <input id="sname" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="oname">Aapka naam</label>
        <input id="oname" value={owner} onChange={(e) => setOwner(e.target.value)} />
        <span className="hint">Home screen par aapko isi naam se namaste bolenge.</span>
      </div>
      {error && <span className="err">{error}</span>}
    </Sheet>
  )
}

function AboutSheet ({ onClose }) {
  return (
    <Sheet title="Kaise kaam karta hai" onClose={onClose}>
      <div className="card card-pad" style={{ fontSize: 14, lineHeight: 1.65, color: 'var(--ink-2)' }}>
        <p style={{ marginTop: 0 }}>
          <b>Saara khata is phone me rehta hai.</b> Koi server nahi, koi account
          nahi, koi internet zaroori nahi. Isliye dukaan ka network chala jaye
          to bhi khata chalta rehta hai.
        </p>
        <p>
          <b>Paisa poore paise me ginaa jata hai</b> — decimal ki galti ka
          sawaal hi nahi.
        </p>
        <p>
          <b>Koi entry kabhi mitti nahi.</b> Galti sudhaarne par ulti entry
          judti hai, dono record me rehti hain.
        </p>
        <p style={{ marginBottom: 0 }}>
          <b>Har entry ek hi baar likhi jati hai</b>, chahe do baar dab jaye.
        </p>
      </div>
      <div className="notice">
        <Alert />
        <span>
          Khata sirf is phone me hone ka matlab — phone kho gaya aur backup nahi
          tha, to khata chala gaya. Settings se hafte me ek backup zaroor lijiye.
        </span>
      </div>
    </Sheet>
  )
}
