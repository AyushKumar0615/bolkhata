import { useState, useEffect, useRef } from 'react'
import { LANGUAGES, ttsSupported, sttSupported } from '../lib/speech.js'
import { exportBackup, backupToBlob, backupFilename, restoreBackup, transactionsToCsv } from '../data/backup.js'
import { isLockSet, setPin, removePin, validatePin, lockSupported } from '../data/lock.js'
import { loadDemoData } from '../data/demoData.js'
import * as repo from '../data/repository.js'
import { clockTime, shortDate } from '../lib/display.js'
import Sheet from '../components/Sheet.jsx'
import {
  Download, Upload, Lock, Shield, User, FileText, Alert, Check, Info, Trash
} from '../components/icons.jsx'

export default function SettingsScreen ({ lang, ledger, onLang, onToast, onReload }) {
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState('')
  const [pinSheet, setPinSheet] = useState(false)
  const [auditSheet, setAuditSheet] = useState(false)
  const [shopSheet, setShopSheet] = useState(false)
  const fileRef = useRef(null)

  useEffect(() => { isLockSet().then(setLocked) }, [pinSheet])

  const hasDemo = ledger.transactions.some((t) => t.source === 'demo')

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
      onToast(`${backup.counts.transactions} entries export ho gayi`)
    } catch (err) {
      onToast(err.message || 'Export fail ho gaya', null, 'danger')
    }
    setBusy('')
  }

  const doCsv = () => {
    const csv = transactionsToCsv(ledger.transactions, ledger.customers)
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      backupFilename(ledger.shop).replace('.json', '.csv'))
    onToast('CSV download ho gayi')
  }

  const doImport = async (file) => {
    if (!file) return
    setBusy('import')
    try {
      const data = JSON.parse(await file.text())
      const result = await restoreBackup(data, { shopId: ledger.shop.id })
      await ledger.load()
      onToast(
        `${result.added.transactions} nayi entries aayi, ${result.skipped.transactions} pehle se thi`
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
      onToast(`${r.customers} demo grahak aur ${r.transactions} entries aa gayi`)
    } catch (err) {
      onToast(err.message || 'Demo data load nahi hua', null, 'danger')
    }
    setBusy('')
  }

  return (
    <div className="page">
      <div className="section"><h2>Settings</h2></div>

      {/* shop */}
      <div className="card">
        <button className="setting-row" onClick={() => setShopSheet(true)}>
          <span className="avatar sm" style={{ background: 'var(--b-700)' }} aria-hidden="true"><User style={{ width: 15, height: 15 }} /></span>
          <span className="setting-body">
            <span className="setting-title">{ledger.shop?.name}</span>
            <span className="setting-sub">
              {ledger.customers.length} grahak · {ledger.transactions.length} entries
            </span>
          </span>
          <span style={{ color: 'var(--ink-4)' }}>›</span>
        </button>
      </div>

      {/* language */}
      <div>
        <div className="list-group-label">Bhasha</div>
        <div className="card card-pad">
          <div className="segment" style={{ flexWrap: 'wrap' }}>
            {LANGUAGES.map((l) => (
              <button
                key={l.code}
                aria-pressed={lang === l.code}
                className={lang === l.code ? 'payment' : ''}
                onClick={() => onLang(l.code)}
                style={{ flex: '1 1 40%' }}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 10, lineHeight: 1.5 }}>
            Voice {sttSupported ? 'chal rahi hai' : 'is browser me nahi chalti'} ·
            Bol kar jawab {ttsSupported ? 'chalu' : 'band'}
          </div>
        </div>
      </div>

      {/* security */}
      <div>
        <div className="list-group-label">Suraksha</div>
        <div className="card">
          <button className="setting-row" onClick={() => setPinSheet(true)} disabled={!lockSupported}>
            <span className="avatar sm" style={{ background: locked ? 'var(--paid)' : 'var(--n-400)' }} aria-hidden="true">
              <Lock style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">PIN lock</span>
              <span className="setting-sub">
                {!lockSupported ? 'Is browser me nahi chalta' : locked ? 'Chalu hai' : 'Band hai'}
              </span>
            </span>
            <span style={{ color: 'var(--ink-4)' }}>›</span>
          </button>
          <button className="setting-row" onClick={() => setAuditSheet(true)}>
            <span className="avatar sm" style={{ background: 'var(--n-600)' }} aria-hidden="true">
              <Shield style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Audit log</span>
              <span className="setting-sub">Har badlav ka record</span>
            </span>
            <span style={{ color: 'var(--ink-4)' }}>›</span>
          </button>
        </div>
        <div className="notice info" style={{ marginTop: 10 }}>
          <Info />
          <span>
            PIN app ko lock karta hai, lekin data ko encrypt nahi karta. Phone
            ke developer tools se data phir bhi padha ja sakta hai.
          </span>
        </div>
      </div>

      {/* data */}
      <div>
        <div className="list-group-label">Data</div>
        <div className="card">
          <button className="setting-row" onClick={doExport} disabled={busy === 'export'}>
            <span className="avatar sm" style={{ background: 'var(--b-700)' }} aria-hidden="true">
              <Download style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Backup banaiye</span>
              <span className="setting-sub">Poora khata ek JSON file me</span>
            </span>
          </button>
          <button className="setting-row" onClick={doCsv}>
            <span className="avatar sm" style={{ background: 'var(--paid)' }} aria-hidden="true">
              <FileText style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">CSV nikaliye</span>
              <span className="setting-sub">Excel ya accountant ke liye</span>
            </span>
          </button>
          <button className="setting-row" onClick={() => fileRef.current?.click()} disabled={busy === 'import'}>
            <span className="avatar sm" style={{ background: 'var(--warn)' }} aria-hidden="true">
              <Upload style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Backup se wapas laiye</span>
              <span className="setting-sub">Jo entries pehle se hain woh dobara nahi aayengi</span>
            </span>
          </button>
          <input
            ref={fileRef} type="file" accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => doImport(e.target.files?.[0])}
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
        <div className="list-group-label">Demo</div>
        <div className="card">
          <button className="setting-row" onClick={doDemo} disabled={busy === 'demo'}>
            <span className="avatar sm" style={{ background: 'var(--warn)' }} aria-hidden="true">
              <Info style={{ width: 15, height: 15 }} />
            </span>
            <span className="setting-body">
              <span className="setting-title">Demo data load kijiye</span>
              <span className="setting-sub">
                {hasDemo ? 'Pehle se load hai — dobara daalne par aur jud jayega' : '6 namune ke grahak, dikhane ke liye'}
              </span>
            </span>
          </button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 8, lineHeight: 1.55 }}>
          Demo entries par "demo" ka nishaan lagta hai, taaki asli hisaab se
          alag dikhein. Ye apne aap kabhi load nahi hoti.
        </div>
      </div>

      <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-4)', padding: '8px 0 4px', lineHeight: 1.6 }}>
        Bolkhata 2.0 · Saara data is phone me<br />
        Koi server nahi · Koi account nahi
      </div>

      {pinSheet && (
        <PinSheet
          locked={locked}
          onClose={() => setPinSheet(false)}
          onToast={onToast}
        />
      )}
      {auditSheet && <AuditSheet ledger={ledger} onClose={() => setAuditSheet(false)} />}
      {shopSheet && (
        <ShopSheet
          ledger={ledger}
          onClose={() => setShopSheet(false)}
          onToast={onToast}
        />
      )}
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
      onToast('PIN lag gaya')
      onClose()
    } catch (err) { setError(err.message) }
  }

  return (
    <Sheet
      title={locked ? 'PIN hataiye' : 'PIN lagaiye'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 100px' }}>Rehne dein</button>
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
            <span>PIN bhool gaye to khata kholne ka koi doosra raasta nahi hai. Backup pehle bana lijiye.</span>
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
        <div style={{ display: 'grid', placeItems: 'center', padding: 30 }}><span className="spinner" /></div>
      ) : rows.length === 0 ? (
        <div className="empty"><p>Abhi koi record nahi.</p></div>
      ) : (
        <div className="card card-pad" style={{ paddingTop: 2, paddingBottom: 2 }}>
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

function ShopSheet ({ ledger, onClose, onToast }) {
  const [name, setName] = useState(ledger.shop?.name || '')
  const [owner, setOwner] = useState(ledger.shop?.ownerName || '')
  const [error, setError] = useState('')

  const save = async () => {
    if (!name.trim()) { setError('Dukaan ka naam chahiye'); return }
    try {
      await ledger.updateShop({ name: name.trim(), ownerName: owner.trim() })
      onToast('Save ho gaya')
      onClose()
    } catch (err) { setError(err.message) }
  }

  return (
    <Sheet
      title="Dukaan ki jaankari"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose} style={{ flex: '0 0 100px' }}>Rehne dein</button>
          <button className="btn btn-primary" onClick={save} style={{ flex: 1 }}><Check /> Save</button>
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
      </div>
      {error && <span className="err">{error}</span>}
    </Sheet>
  )
}
