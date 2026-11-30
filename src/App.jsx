import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react'
import { useLedger, ledger } from './hooks/useLedger.js'
import { toPaise, formatPaise, MoneyError } from './data/money.js'
import { uuid } from './data/ids.js'
import { isSupported as dbSupported } from './data/db.js'
import { isLockSet } from './data/lock.js'
import { readLegacy, alreadyMigrated, migrateLegacy } from './data/migrate.js'

import { parseUtterance } from './lib/parser.js'
import { listen, speak, stopSpeaking, detectYesNo, sttSupported, LANGUAGES } from './lib/speech.js'
import {
  t, readBackEntry, spokenBalance, spokenTotal, spokenSaved, spokenNotUnderstood
} from './lib/i18n.js'

import { BottomNav, Sidebar } from './components/Navigation.jsx'
import { SuccessPop } from './components/ui.jsx'
import ConfirmSheet from './components/ConfirmSheet.jsx'
import ManualSheet from './components/ManualSheet.jsx'
import Onboarding from './components/Onboarding.jsx'
import LockScreen from './components/LockScreen.jsx'
import { getVoicePrefs } from './lib/voicePrefs.js'
import { Settings as SettingsIcon, Back, Check } from './components/icons.jsx'

/*
 * Eager: the dashboard is what opens, and the voice screen is one tap away
 * behind the mic. Making a shopkeeper wait for a chunk after pressing the mic
 * would be the one delay this app cannot afford.
 *
 * Lazy: everything else. Khata, Hisaab, Yaad, Settings and the customer sheet
 * are all reached by a deliberate tap, which is long enough to fetch a chunk
 * on a 3G connection, and together they are more than half the code.
 */
import DashboardScreen from './screens/DashboardScreen.jsx'
import VoiceScreen from './screens/VoiceScreen.jsx'

const CustomersScreen = lazy(() => import('./screens/CustomersScreen.jsx'))
const ActivityScreen = lazy(() => import('./screens/ActivityScreen.jsx'))
const RemindersScreen = lazy(() => import('./screens/RemindersScreen.jsx'))
const SettingsScreen = lazy(() => import('./screens/SettingsScreen.jsx'))
const CustomerSheet = lazy(() => import('./components/CustomerSheet.jsx'))

/**
 * What shows while a chunk loads.
 *
 * Deliberately not a spinner: on a fast connection the chunk arrives in a
 * frame or two and a spinner would flash, which reads as a fault. An empty
 * block of the right height just looks like the screen is still painting.
 */
function ScreenFallback () {
  return <div className="screen-loading" aria-busy="true" aria-live="polite" />
}

export default function App () {
  const [boot, setBoot] = useState({ state: 'loading', error: null, legacy: null })
  const [needsUnlock, setNeedsUnlock] = useState(false)
  useLedger()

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
        <strong style={{ color: 'var(--debt)', fontSize: 16 }}>Khata nahi khul paaya</strong>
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
 * Shell — everything below assumes a loaded, unlocked ledger
 * ------------------------------------------------------------------ */

/**
 * The line under the shop name in the app bar.
 *
 * Was a fixed table of English and Hinglish strings, one of which ('Bol' plus
 * a stray Devanagari matra) was a mojibake that rendered as "Bolें". These now
 * come from the same i18n table as the navigation, so the header and the tab
 * bar always agree and a Kannada or Tamil user sees their own script.
 */
const viewTitle = (lang, view) => ({
  dashboard: t(lang, 'tabHome'),
  voice: t(lang, 'tabBol'),
  customers: t(lang, 'tabKhata'),
  activity: t(lang, 'tabHisaab'),
  reminders: t(lang, 'tabYaad'),
  settings: t(lang, 'titleSettings')
})[view] || 'बोलखाता'

function Shell () {
  useLedger()
  const [view, setView] = useState('dashboard')

  const [phase, setPhase] = useState('idle')
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [voiceError, setVoiceError] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [drafts, setDrafts] = useState([])
  const [saveError, setSaveError] = useState(null)
  const [celebrate, setCelebrate] = useState(false)

  const [manual, setManual] = useState(null)
  const [openCustomerId, setOpenCustomerId] = useState(null)
  const [toast, setToast] = useState(null)

  const micSession = useRef(null)
  const confirmSession = useRef(null)
  const toastTimer = useRef(null)
  const celebrateTimer = useRef(null)

  const lang = ledger.shop?.lang || 'hi-IN'
  const customers = useMemo(() => ledger.withBalances(), [ledger.version])
  const overdue = useMemo(() => ledger.overdue(7), [ledger.version])
  const recent = useMemo(() => ledger.recentTransactions(6), [ledger.version])
  const series = useMemo(() => ledger.dailySeries(14), [ledger.version])

  const summary = useMemo(() => {
    const day = ledger.daySummary()
    const month = ledger.collectionStats(30)
    return {
      ...day,
      transactionCount: ledger.transactions.length,
      given30Paise: month.givenPaise,
      collected30Paise: month.collectedPaise,
      rate30: month.rate,
      activeCustomers: month.activeCustomers
    }
  }, [ledger.version])

  const showToast = useCallback((message, action = null, tone = '') => {
    clearTimeout(toastTimer.current)
    setToast({ message, action, tone })
    toastTimer.current = setTimeout(() => setToast(null), action ? 7000 : 3000)
  }, [])

  useEffect(() => () => {
    clearTimeout(toastTimer.current)
    clearTimeout(celebrateTimer.current)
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
          idempotencyKey: d.idempotencyKey,
          source: d.source || 'voice',
          transcript: d.clause || ''
        })
        if (!duplicate) written.push(transaction)
      }
    } catch (err) {
      // Persisting failed, so memory stays untouched and the owner is told.
      setSaveError(err.message || 'Save nahi hua. Phir se koshish kijiye.')
      setPhase('confirm')
      return
    }

    setDrafts([])
    setTranscript('')
    setInterim('')
    setPhase('saved')

    if (written.length > 0) {
      setCelebrate(true)
      clearTimeout(celebrateTimer.current)
      celebrateTimer.current = setTimeout(() => setCelebrate(false), 900)
    }

    if (getVoicePrefs().readBack) speak(spokenSaved(lang), { lang })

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
        },
        'good'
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
    setView('voice')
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

      // An identical entry moments ago looks exactly like an accidental
      // second confirm, so flag it — but never block it.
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
    const prefs = getVoicePrefs()

    const afterReadBack = () => {
      // Hands-free confirmation only when nothing is flagged. If a name is
      // ambiguous or an entry looks duplicated, the owner should look.
      if (!needsAttention && sttSupported && prefs.handsFree) startConfirmListening(prepared)
    }

    if (prefs.readBack) speak(sentence, { lang, rate: prefs.rate }).then(afterReadBack)
    else afterReadBack()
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

  const goVoice = useCallback(() => {
    setView('voice')
    if (sttSupported && phase === 'idle') startListening()
  }, [phase, startListening])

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
    setCelebrate(true)
    clearTimeout(celebrateTimer.current)
    celebrateTimer.current = setTimeout(() => setCelebrate(false), 900)
    showToast(t(lang, 'saved'), {
      label: t(lang, 'undo'),
      run: async () => {
        setToast(null)
        await ledger.reverse(transaction.id, { reason: 'Undo', idempotencyKey: uuid() })
        showToast('Wapas le liya')
      }
    }, 'good')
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
  const isSettings = view === 'settings'

  return (
    <div className="app">
      <Sidebar
        lang={lang} view={view} onView={setView}
        remindCount={overdue.length} shop={ledger.shop}
      />

      <div className="shell-main">
        <header className="appbar">
          {isSettings ? (
            <>
              <button className="icon-btn" onClick={() => setView('dashboard')} aria-label="Back">
                <Back />
              </button>
              <div className="brand"><div className="brand-name">{t(lang, 'titleSettings')}</div></div>
            </>
          ) : (
            <>
              <div className="brand">
                <div className="brand-mark" aria-hidden="true">बो</div>
                <div style={{ minWidth: 0 }}>
                  <div className="brand-name">{ledger.shop?.name}</div>
                  <div className="brand-sub">{viewTitle(lang, view)}</div>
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
              <button className="icon-btn" onClick={() => setView('settings')} aria-label="Settings">
                <SettingsIcon />
              </button>
            </>
          )}
        </header>

        {!sttSupported && !isSettings && (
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
          {/*
            One Suspense boundary around the whole switch rather than one per
            screen: only one view is mounted at a time, so a single boundary is
            all that can ever be pending, and it keeps the fallback identical
            whichever screen is loading.
          */}
          <Suspense fallback={<ScreenFallback />}>
          {view === 'dashboard' && (
            <DashboardScreen
              lang={lang} shop={ledger.shop} summary={summary}
              customers={customers} recent={recent} series={series}
              overdueCount={overdue.length}
              onVoice={goVoice}
              onAddEntry={(type) => setManual({ type })}
              onOpenCustomer={setOpenCustomerId}
              onGoCustomers={() => setView('customers')}
              onGoActivity={() => setView('activity')}
              onGoReminders={() => setView('reminders')}
            />
          )}

          {view === 'voice' && (
            <VoiceScreen
              lang={lang} phase={phase} transcript={transcript} interim={interim}
              error={voiceError} answer={answer} drafts={drafts}
              customers={customers} sttSupported={sttSupported}
              onStart={startListening} onStop={stopListening}
              onManual={() => setManual({})} onExample={handleUtterance}
              onOpenCustomer={setOpenCustomerId}
            />
          )}

          {view === 'customers' && (
            <CustomersScreen
              lang={lang} customers={customers}
              onOpen={setOpenCustomerId} onAdd={() => setManual({})}
            />
          )}

          {view === 'activity' && (
            <ActivityScreen
              lang={lang} ledger={ledger} customers={ledger.customers}
              onOpenCustomer={setOpenCustomerId}
            />
          )}

          {view === 'reminders' && (
            <RemindersScreen
              lang={lang} shop={ledger.shop} ledger={ledger} overdue={overdue}
              onToast={showToast} onOpenCustomer={setOpenCustomerId}
            />
          )}

          {view === 'settings' && (
            <SettingsScreen
              lang={lang} ledger={ledger} onLang={changeLang} onToast={showToast}
            />
          )}
          </Suspense>
        </main>
      </div>

      {/* Always visible, Settings included — hiding it there left the only
          way out as a single back arrow. */}
      <BottomNav
        lang={lang} view={view} onView={setView}
        remindCount={overdue.length} listening={phase === 'listening'}
      />

      {(phase === 'confirm' || phase === 'saving') && drafts.length > 0 && (
        <ConfirmSheet
          lang={lang} drafts={drafts} customers={customers} transcript={transcript}
          saving={phase === 'saving'} error={saveError}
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

      {manual && (
        <ManualSheet
          lang={lang} customers={customers}
          presetCustomerId={manual.customerId}
          presetType={manual.type}
          onSave={saveManual}
          onClose={() => setManual(null)}
        />
      )}

      {openCustomer && (
        // No fallback: a sheet that has not loaded should show nothing rather
        // than an empty panel sliding up over the ledger.
        <Suspense fallback={null}>
          <CustomerSheet
            lang={lang} customer={openCustomer} shop={ledger.shop}
            onClose={() => setOpenCustomerId(null)}
            onSpeak={(txt) => speak(txt, { lang })}
            onReverse={reverseTxn}
            onEdit={editCustomer}
            onAddEntry={(id, type) => { setOpenCustomerId(null); setManual({ customerId: id, type }) }}
          />
        </Suspense>
      )}

      <SuccessPop show={celebrate} icon={Check} />

      {toast && (
        <div className={`toast${toast.tone ? ' ' + toast.tone : ''}`} role="status">
          <span>{toast.message}</span>
          {toast.action && <button onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      )}
    </div>
  )
}
