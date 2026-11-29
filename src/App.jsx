import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useLedger, ledger } from './hooks/useLedger.js'
import { toPaise, formatPaise, MoneyError } from './data/money.js'
import { TXN_TYPES } from './data/repository.js'
import { uuid } from './data/ids.js'
import { isSupported as dbSupported } from './data/db.js'
import { isLockSet } from './data/lock.js'
import { readLegacy, alreadyMigrated, migrateLegacy } from './data/migrate.js'

import { parseUtterance } from './lib/parser.js'
import { listen, speak, stopSpeaking, detectYesNo, sttSupported, LANGUAGES } from './lib/speech.js'
import {
  t, readBackEntry, spokenBalance, spokenTotal, spokenSaved, spokenNotUnderstood
} from './lib/i18n.js'

import TabBar from './components/TabBar.jsx'
import ConfirmSheet from './components/ConfirmSheet.jsx'
import ManualSheet from './components/ManualSheet.jsx'
import CustomerSheet from './components/CustomerSheet.jsx'
import Onboarding from './components/Onboarding.jsx'
import LockScreen from './components/LockScreen.jsx'
import VoiceScreen from './screens/VoiceScreen.jsx'
import CustomersScreen from './screens/CustomersScreen.jsx'
import ActivityScreen from './screens/ActivityScreen.jsx'
import RemindersScreen from './screens/RemindersScreen.jsx'
import SettingsScreen from './screens/SettingsScreen.jsx'
import { Settings as SettingsIcon, Back } from './components/icons.jsx'

export default function App () {
  const [boot, setBoot] = useState({ state: 'loading', error: null, legacy: null })
  const [needsUnlock, setNeedsUnlock] = useState(false)
  useLedger()

  /* ---------------- boot ---------------- */

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!dbSupported()) {
        setBoot({ state: 'unsupported', error: 'Is browser me database nahi chalta.' })
        return
      }
      try {
        await ledger.load()
        const legacy = (await alreadyMigrated()) ? null : readLegacy()
        const locked = await isLockSet()
        if (cancelled) return
        setNeedsUnlock(locked && !!ledger.shop)
        setBoot({ state: ledger.shop ? 'ready' : 'onboarding', error: null, legacy })
      } catch (err) {
        if (!cancelled) setBoot({ state: 'error', error: err.message || String(err) })
      }
    })()
    return () => { cancelled = true }
  }, [])

  const createShop = useCallback(async (details) => {
    const shop = await ledger.createShop(details)
    const legacy = (await alreadyMigrated()) ? null : readLegacy()
    if (legacy) {
      await migrateLegacy(legacy, shop.id)
      await ledger.load()
    }
    setBoot((b) => ({ ...b, state: 'ready' }))
  }, [])

  if (boot.state === 'loading') {
    return <div className="boot"><span className="spinner" />Khata khul raha hai…</div>
  }
  if (boot.state === 'unsupported' || boot.state === 'error') {
    return (
      <div className="boot" style={{ padding: 32, textAlign: 'center' }}>
        <strong style={{ color: 'var(--owed)', fontSize: 16 }}>Khata nahi khul paaya</strong>
        <p style={{ maxWidth: 320, lineHeight: 1.6 }}>{boot.error}</p>
        <p style={{ fontSize: 12.5 }}>
          Private/incognito window me IndexedDB band ho sakta hai. Normal window
          me kholkar dekhiye.
        </p>
      </div>
    )
  }
  if (boot.state === 'onboarding') {
    return <Onboarding onCreate={createShop} legacyFound={!!boot.legacy} />
  }
  if (needsUnlock) {
    return <LockScreen shopName={ledger.shop?.name} onUnlock={() => setNeedsUnlock(false)} />
  }
  return <Shell />
}

/* ------------------------------------------------------------------ *
 * Main shell — everything below here assumes a loaded, unlocked ledger
 * ------------------------------------------------------------------ */

function Shell () {
  useLedger()
  const [tab, setTab] = useState('voice')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const [phase, setPhase] = useState('idle')
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [voiceError, setVoiceError] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [drafts, setDrafts] = useState([])
  const [saveError, setSaveError] = useState(null)

  const [manual, setManual] = useState(null)
  const [openCustomerId, setOpenCustomerId] = useState(null)
  const [toast, setToast] = useState(null)

  const micSession = useRef(null)
  const confirmSession = useRef(null)
  const toastTimer = useRef(null)

  const lang = ledger.shop?.lang || 'hi-IN'
  const customers = useMemo(() => ledger.withBalances(), [ledger.version])
  const summary = useMemo(() => {
    const s = ledger.daySummary()
    return {
      ...s,
      owingCount: customers.filter((c) => c.balancePaise > 0).length,
      customerCount: customers.length
    }
  }, [ledger.version, customers])
  const overdue = useMemo(() => ledger.overdue(7), [ledger.version])
  const recent = useMemo(() => ledger.recentTransactions(5), [ledger.version])

  const showToast = useCallback((message, action = null, tone = '') => {
    clearTimeout(toastTimer.current)
    setToast({ message, action, tone })
    toastTimer.current = setTimeout(() => setToast(null), action ? 7000 : 3000)
  }, [])

  useEffect(() => () => {
    clearTimeout(toastTimer.current)
    micSession.current?.abort()
    confirmSession.current?.abort()
    stopSpeaking()
  }, [])

  /* ---------------- saving ---------------- */

  const saveDrafts = useCallback(async (list) => {
    confirmSession.current?.abort()
    const items = list || drafts
    if (!items.length) return

    setPhase('saving')
    setSaveError(null)
    const written = []

    try {
      for (const d of items) {
        let customerId = d.chosenCustomerId
        if (!customerId) {
          const name = (d.chosenName || '').trim()
          if (!name) continue
          const c = await ledger.addCustomer({ name, lang })
          customerId = c.id
        }
        const { transaction, duplicate } = await ledger.record({
          customerId,
          type: d.chosenType,
          amountPaise: d.chosenAmountPaise,
          // Generated once per draft, so a retry writes nothing new.
          idempotencyKey: d.idempotencyKey,
          source: d.source || 'voice',
          transcript: d.clause || ''
        })
        if (!duplicate) written.push(transaction)
      }
    } catch (err) {
      // Persisting failed, so nothing goes into memory and the owner is told.
      setSaveError(err.message || 'Save nahi hua. Phir se koshish kijiye.')
      setPhase('confirm')
      return
    }

    setDrafts([])
    setTranscript('')
    setInterim('')
    setPhase('saved')
    speak(spokenSaved(lang), { lang })

    if (written.length === 0) {
      showToast('Yeh entry pehle se likhi hui thi')
    } else {
      showToast(
        written.length > 1 ? `${written.length} entries likh di` : t(lang, 'saved'),
        {
          label: t(lang, 'undo'),
          run: async () => {
            setToast(null)
            try {
              for (const txn of written) {
                await ledger.reverse(txn.id, { reason: 'Undo', idempotencyKey: uuid() })
              }
              showToast('Wapas le liya')
            } catch (err) {
              showToast(err.message || 'Wapas nahi liya ja saka', null, 'danger')
            }
          }
        }
      )
    }

    setTimeout(() => setPhase((p) => (p === 'saved' ? 'idle' : p)), 1400)
  }, [drafts, lang, showToast])

  const cancelDrafts = useCallback(() => {
    confirmSession.current?.abort()
    stopSpeaking()
    setDrafts([])
    setSaveError(null)
    setPhase('idle')
    setTranscript('')
    setInterim('')
  }, [])

  const startConfirmListening = useCallback((prepared) => {
    confirmSession.current?.abort()
    confirmSession.current = listen({
      lang,
      onResult: ({ text }) => {
        const verdict = detectYesNo(text)
        if (verdict === 'yes') saveDrafts(prepared)
        else if (verdict === 'no') cancelDrafts()
      },
      onError: () => {}
    })
  }, [lang, saveDrafts, cancelDrafts])

  /* ---------------- understanding ---------------- */

  const handleUtterance = useCallback((text) => {
    setTranscript(text)
    setInterim('')
    setPhase('thinking')
    setVoiceError(null)
    setSaveError(null)

    const result = parseUtterance(text, { customers: ledger.customers })

    /* --- a question --- */
    if (result.intent === 'query') {
      const q = result.query
      let shown
      let spoken

      if (q.kind === 'customer_balance') {
        const bal = ledger.balanceOf(q.customerId)
        spoken = spokenBalance(lang, q.name, Math.round(bal / 100))
        shown = {
          title: q.name,
          amountPaise: Math.abs(bal),
          tone: bal > 0 ? 'owed' : 'paid',
          meta: bal > 0 ? 'baaki hai' : 'hisaab saaf hai'
        }
      } else if (q.kind === 'collection_today') {
        const s = ledger.daySummary()
        spoken = {
          'hi-IN': `Aaj ${Math.round(s.collectedPaise / 100)} rupaye vasool hue, ${s.count} entries me.`,
          'kn-IN': `Ivattu ${Math.round(s.collectedPaise / 100)} rupayi vasool aagide.`,
          'ta-IN': `Indru ${Math.round(s.collectedPaise / 100)} rupaai vasool aagiyadhu.`,
          'en-IN': `${Math.round(s.collectedPaise / 100)} rupees collected today.`
        }[lang]
        shown = {
          title: t(lang, 'collectedToday'),
          amountPaise: s.collectedPaise,
          tone: 'paid',
          meta: `${formatPaise(s.givenPaise)} udhaar diya · ${s.count} entries`
        }
      } else {
        const owing = customers.filter((c) => c.balancePaise > 0)
        const total = owing.reduce((s, c) => s + c.balancePaise, 0)
        spoken = spokenTotal(lang, Math.round(total / 100), owing.length)
        shown = {
          title: t(lang, 'totalOutstanding'),
          amountPaise: total,
          tone: 'owed',
          meta: `${owing.length} logon se`,
          people: owing.slice(0, 5),
          note: q.unknownName ? `"${q.unknownName}" khate me nahi mila — ye poora hisaab hai.` : null
        }
      }

      setAnswer({ ...shown, spoken })
      setPhase('answered')
      speak(spoken, { lang })
      return
    }

    /* --- not understood --- */
    if (result.intent !== 'entries' || !result.entries.length) {
      const need = result.needs?.[0]
      setVoiceError(
        need === 'amount'
          ? 'Amount nahi mila. Jaise boliye: "Ramesh ji ke naam 250 likh do"'
          : need === 'name'
            ? 'Naam nahi mila. Kiske khate me likhna hai?'
            : 'Samajh nahi aaya. Phir se boliye.'
      )
      setPhase('idle')
      speak(spokenNotUnderstood(lang), { lang })
      return
    }

    /* --- entries, pending confirmation --- */
    const prepared = result.entries.map((e, i) => {
      const rupees = e.amount
      const amountPaise = e.amountPaise ?? Math.round(rupees * 100)
      const needs = [...e.needs]

      // Warn when an identical entry went in moments ago — an accidental
      // second confirm looks exactly like a real second sale.
      if (e.customerId) {
        const similar = ledger.findRecentSimilar({
          customerId: e.customerId, type: e.type, amountPaise
        })
        if (similar) needs.push('duplicate_warning')
      }

      return {
        ...e,
        key: `d${Date.now()}_${i}`,
        idempotencyKey: uuid(),
        chosenCustomerId: e.customerId,
        chosenType: e.type,
        chosenAmountPaise: amountPaise,
        amountText: String(rupees),
        chosenName: e.customerName,
        needs,
        source: 'voice'
      }
    })

    setDrafts(prepared)
    setPhase('confirm')

    const sentence = prepared
      .map((d) => readBackEntry(lang, {
        type: d.chosenType,
        amount: Math.round(d.chosenAmountPaise / 100),
        customerName: d.chosenName || '—'
      }))
      .join(' ')

    const needsAttention = prepared.some((d) => d.needs.length > 0)

    speak(sentence, { lang }).then(() => {
      // Hands-free confirmation only when nothing is flagged. If a name is
      // ambiguous or an entry looks duplicated, the owner should look.
      if (!needsAttention && sttSupported) startConfirmListening(prepared)
    })
  }, [lang, customers, startConfirmListening])

  /* ---------------- mic ---------------- */

  const startListening = useCallback(() => {
    stopSpeaking()
    confirmSession.current?.abort()
    setVoiceError(null)
    setAnswer(null)
    setTranscript('')
    setInterim('')
    setPhase('listening')

    micSession.current = listen({
      lang,
      onPartial: (txt) => setInterim(txt),
      onResult: ({ text }) => handleUtterance(text),
      onError: (err) => { setVoiceError(err.message); setPhase('idle') },
      onEnd: () => setPhase((p) => (p === 'listening' ? 'idle' : p))
    })
  }, [lang, handleUtterance])

  const stopListening = useCallback(() => micSession.current?.stop(), [])

  const updateDraft = useCallback((key, patch) => {
    setDrafts((ds) => ds.map((d) => {
      if (d.key !== key) return d
      const next = { ...d, ...patch }
      if ('amountText' in patch) {
        try {
          next.chosenAmountPaise = toPaise(patch.amountText)
        } catch (err) {
          next.chosenAmountPaise = err instanceof MoneyError ? 0 : next.chosenAmountPaise
        }
      }
      return next
    }))
  }, [])

  /* ---------------- manual + customer actions ---------------- */

  const saveManual = useCallback(async ({ customerId, newName, phone, type, amountPaise, note }) => {
    let id = customerId
    if (!id && newName) {
      const c = await ledger.addCustomer({ name: newName, phone, lang })
      id = c.id
    }
    if (!id) throw new Error('Grahak chuniye')
    const { transaction } = await ledger.record({
      customerId: id, type, amountPaise, idempotencyKey: uuid(), source: 'manual', note
    })
    setManual(null)
    showToast(t(lang, 'saved'), {
      label: t(lang, 'undo'),
      run: async () => {
        setToast(null)
        await ledger.reverse(transaction.id, { reason: 'Undo', idempotencyKey: uuid() })
        showToast('Wapas le liya')
      }
    })
  }, [lang, showToast])

  const reverseTxn = useCallback(async (txn, reason) => {
    try {
      await ledger.reverse(txn.id, { reason, idempotencyKey: uuid() })
      showToast('Entry wapas le li')
    } catch (err) {
      showToast(err.message || 'Wapas nahi liya ja saka', null, 'danger')
    }
  }, [showToast])

  const editCustomer = useCallback(async (id, patch) => {
    try {
      await ledger.editCustomer(id, patch)
      showToast('Save ho gaya')
    } catch (err) {
      showToast(err.message || 'Save nahi hua', null, 'danger')
    }
  }, [showToast])

  const changeLang = useCallback(async (code) => {
    stopSpeaking()
    await ledger.updateShop({ lang: code })
  }, [])

  const openCustomer = customers.find((c) => c.id === openCustomerId) || null

  /* ---------------- render ---------------- */

  return (
    <div className="app">
      <header className="appbar">
        {settingsOpen ? (
          <>
            <button className="icon-btn" onClick={() => setSettingsOpen(false)} aria-label="Back">
              <Back />
            </button>
            <div className="brand"><div className="brand-name">Settings</div></div>
          </>
        ) : (
          <>
            <div className="brand">
              <div className="brand-mark" aria-hidden="true">बो</div>
              <div style={{ minWidth: 0 }}>
                <div className="brand-name">{ledger.shop?.name}</div>
                <div className="brand-sub">बोलखाता · Bolkhata</div>
              </div>
            </div>
            <div className="langs" role="group" aria-label="Language">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code} className="lang"
                  aria-pressed={lang === l.code}
                  onClick={() => changeLang(l.code)}
                  title={l.english}
                >
                  {l.short}
                </button>
              ))}
            </div>
            <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Settings">
              <SettingsIcon />
            </button>
          </>
        )}
      </header>

      {!sttSupported && !settingsOpen && (
        <div style={{ padding: '0 16px' }}>
          <div className="notice">
            <span>
              Is browser me voice nahi chalti. Chrome, Edge ya Safari kholiye —
              ya keyboard se entry likhiye.
            </span>
          </div>
        </div>
      )}

      <main className="scroll">
        {settingsOpen ? (
          <SettingsScreen
            lang={lang} ledger={ledger} onLang={changeLang} onToast={showToast}
          />
        ) : tab === 'voice' ? (
          <VoiceScreen
            lang={lang} phase={phase} transcript={transcript} interim={interim}
            error={voiceError} answer={answer} summary={summary}
            recent={recent} customers={ledger.customers} sttSupported={sttSupported}
            onStart={startListening} onStop={stopListening}
            onManual={() => setManual({})} onExample={handleUtterance}
            onOpenCustomer={setOpenCustomerId}
            onSeeAll={() => setTab('activity')}
          />
        ) : tab === 'customers' ? (
          <CustomersScreen
            lang={lang} customers={customers}
            onOpen={setOpenCustomerId} onAdd={() => setManual({})}
          />
        ) : tab === 'activity' ? (
          <ActivityScreen
            lang={lang} ledger={ledger} customers={ledger.customers}
            onOpenCustomer={setOpenCustomerId}
          />
        ) : (
          <RemindersScreen
            lang={lang} shop={ledger.shop} overdue={overdue}
            onToast={showToast} onOpenCustomer={setOpenCustomerId}
          />
        )}
      </main>

      {!settingsOpen && (
        <TabBar lang={lang} tab={tab} onTab={setTab} remindCount={overdue.length} />
      )}

      {phase === 'confirm' && drafts.length > 0 && (
        <ConfirmSheet
          lang={lang} drafts={drafts} customers={customers} transcript={transcript}
          saving={false} error={saveError}
          onChange={updateDraft}
          onConfirm={() => saveDrafts()}
          onCancel={cancelDrafts}
          onReplay={() => {
            const d = drafts[0]
            speak(readBackEntry(lang, {
              type: d.chosenType,
              amount: Math.round(d.chosenAmountPaise / 100),
              customerName: d.chosenName || '—'
            }), { lang })
          }}
        />
      )}

      {phase === 'saving' && drafts.length > 0 && (
        <ConfirmSheet
          lang={lang} drafts={drafts} customers={customers} transcript={transcript}
          saving error={saveError}
          onChange={() => {}} onConfirm={() => {}} onCancel={() => {}} onReplay={() => {}}
        />
      )}

      {manual && (
        <ManualSheet
          lang={lang} customers={customers}
          presetCustomerId={manual.customerId}
          onSave={saveManual}
          onClose={() => setManual(null)}
        />
      )}

      {openCustomer && (
        <CustomerSheet
          lang={lang} customer={openCustomer} shop={ledger.shop}
          onClose={() => setOpenCustomerId(null)}
          onSpeak={(txt) => speak(txt, { lang })}
          onReverse={reverseTxn}
          onEdit={editCustomer}
          onAddEntry={(id) => { setOpenCustomerId(null); setManual({ customerId: id }) }}
        />
      )}

      {toast && (
        <div className={`toast${toast.tone === 'danger' ? ' danger' : ''}`} role="status">
          <span>{toast.message}</span>
          {toast.action && <button onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  )
}
