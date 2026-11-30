import { useState, useEffect, useCallback } from 'react'
import * as engine from '../sync/engine.js'
import * as outbox from '../sync/outbox.js'
import { shortDate, clockTime } from '../lib/display.js'
import Sheet from './Sheet.jsx'
import { Alert, Check, Info, Shield } from './icons.jsx'

/**
 * SyncSheet — the server panel.
 *
 * The hard rule this screen exists to keep: it never says a khata is backed up
 * or shared unless the server it is talking to has said it can do that.
 * `/api/health` reports whether a database is attached; until it says yes, the
 * enable button stays disabled and the copy says the khata is on this phone
 * only.
 *
 * The three sentences this screen will not print are "message sent", "synced"
 * about a queued write, and anything about multiple devices sharing a ledger.
 * Each of them would be the reason a shopkeeper stopped taking backups.
 */
export default function SyncSheet ({ ledger, onClose, onToast }) {
  const [config, setConfig] = useState(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [probe, setProbe] = useState(null)
  const [counts, setCounts] = useState(null)
  const [busy, setBusy] = useState(null)
  const [lastRun, setLastRun] = useState(null)

  const shopId = ledger.shop?.id

  const refresh = useCallback(async () => {
    const c = await engine.loadConfig()
    setConfig(c)
    setUrl(c.url || '')
    setToken(c.token || '')
    if (shopId) setCounts(await outbox.summary(shopId))
  }, [shopId])

  useEffect(() => { refresh() }, [refresh])

  const run = (name, fn) => async () => {
    setBusy(name)
    try { await fn() } catch (err) { onToast?.(err?.message || 'Kuch galat ho gaya') } finally { setBusy(null) }
  }

  const doProbe = run('probe', async () => {
    setProbe(null)
    const result = await engine.probe({ url: url.trim(), token: token.trim() })
    setProbe(result)
    if (!result.reachable) onToast?.('Server se baat nahi ho payi')
  })

  const doEnable = (enabled) => run('save', async () => {
    await engine.saveConfig({ url: url.trim(), token: token.trim(), enabled })
    await refresh()
    onToast?.(enabled ? 'Sync chalu' : 'Sync band')
  })

  const doSyncNow = run('sync', async () => {
    const result = await engine.sync({ shopId })
    setLastRun(result)
    await refresh()
    onToast?.(result.error ? 'Sync adhoora raha' : 'Sync ho gaya')
  })

  const doRetry = run('retry', async () => {
    const n = await outbox.retryBlocked(shopId)
    await refresh()
    onToast?.(n ? `${n} entry phir se qatar me` : 'Kuch rukka hua nahi hai')
  })

  if (!config) return <Sheet title="Server sync" onClose={onClose}><div /></Sheet>

  const active = Boolean(config.enabled && config.url)
  const canEnable = Boolean(probe?.usable)

  return (
    <Sheet title="Server sync" onClose={onClose}>
      <div style={{ display: 'grid', gap: 18 }}>

        {/* Where the khata actually is. First thing on the screen, always. */}
        <div className={active ? 'notice info' : 'notice'}>
          {active ? <Check /> : <Alert />}
          <span>
            {active
              ? 'Khata is phone me hai, aur server par bhi bheja ja raha hai. Backup phir bhi banaiye.'
              : 'Khata sirf is phone me hai. Koi server nahi, koi account nahi. Phone kho gaya to khata bhi chala jayega.'}
          </span>
        </div>

        <div>
          <div className="list-group-label">Server ka pata</div>
          <div className="card card-pad" style={{ display: 'grid', gap: 14 }}>
            <div className="field">
              <label htmlFor="sync-url">Server URL</label>
              <input
                id="sync-url" type="url" inputMode="url" autoComplete="off" spellCheck="false"
                placeholder="https://your-bolkhata.vercel.app"
                value={url} onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="sync-token">Device token</label>
              <input
                id="sync-token" type="password" autoComplete="off" spellCheck="false"
                placeholder="shop_xxx.0000000.xxxxxxxx"
                value={token} onChange={(e) => setToken(e.target.value)}
              />
              <span className="hint">
                Token ek chaabi hai. Jo server chalata hai wahi ise banata hai —
                API.md dekhiye. Kisi ko mat dijiye.
              </span>
            </div>
            <button
              className="btn btn-outline block" onClick={doProbe}
              disabled={!url.trim() || busy === 'probe'}
            >
              {busy === 'probe' ? 'Dekh rahe hain…' : 'Server check kijiye'}
            </button>
          </div>
        </div>

        {/* What the server said about itself. */}
        {probe && (
          <div className={probe.usable ? 'notice info' : 'notice'}>
            {probe.usable ? <Check /> : <Alert />}
            <span>
              {probe.usable
                ? `Server theek hai — ${probe.driver} database juda hua hai.`
                : probe.reason || 'Ye server khata sambhal nahi sakta.'}
            </span>
          </div>
        )}

        <div>
          <div className="list-group-label">Sync</div>
          <div className="card card-pad" style={{ display: 'grid', gap: 12 }}>
            {active ? (
              <>
                <button className="btn btn-primary block" onClick={doSyncNow} disabled={busy === 'sync'}>
                  {busy === 'sync' ? 'Chal raha hai…' : 'Abhi sync kijiye'}
                </button>
                <button className="btn btn-ghost block" onClick={doEnable(false)} disabled={busy === 'save'}>
                  Sync band kijiye
                </button>
              </>
            ) : (
              <>
                <button
                  className="btn btn-primary block" onClick={doEnable(true)}
                  disabled={!canEnable || busy === 'save'}
                >
                  Sync chalu kijiye
                </button>
                {!canEnable && (
                  <span className="hint">
                    Pehle server check kijiye. Jab tak server khud na kahe ki
                    uske paas database hai, sync chalu nahi hoga — warna hum
                    aapse jhooth kahenge ki khata safe hai.
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* The queue, counted from rows. */}
        {counts && (active || counts.pending > 0 || counts.blocked > 0) && (
          <div>
            <div className="list-group-label">Qatar</div>
            <div className="card card-pad" style={{ display: 'grid', gap: 10 }}>
              <SyncStat label="Bheja jaana baaki" value={counts.pending} />
              <SyncStat
                label="Rukka hua" value={counts.blocked}
                tint={counts.blocked ? 'var(--clay-600)' : undefined}
              />
              {counts.oldestPendingAt && (
                <SyncStat
                  label="Sabse purani"
                  value={`${shortDate(counts.oldestPendingAt)}, ${clockTime(counts.oldestPendingAt)}`}
                />
              )}
              {counts.blocked > 0 && (
                <button className="btn btn-outline block" onClick={doRetry} disabled={busy === 'retry'}>
                  Rukki hui entries phir se bhejiye
                </button>
              )}
            </div>
            {counts.pending > 0 && (
              <div className="notice info" style={{ marginTop: 10 }}>
                <Info />
                <span>
                  Ye entries khate me pehle se likhi hui hain. Qatar ka matlab
                  sirf itna hai ki server tak nahi pahunchi.
                </span>
              </div>
            )}
          </div>
        )}

        {config.lastError && (
          <div className="notice danger">
            <Alert /><span>{config.lastError}</span>
          </div>
        )}

        {/* Conflicts. Shown, never resolved by guessing. */}
        {lastRun?.pulled?.conflicts?.length > 0 && (
          <div>
            <div className="list-group-label">Takrav</div>
            <div className="card card-pad" style={{ display: 'grid', gap: 10 }}>
              <div className="notice">
                <Shield />
                <span>
                  {lastRun.pulled.conflicts.length} entry par server aur phone
                  alag baat keh rahe hain. Phone wali entry waise hi rakhi gayi
                  hai — kuch badla nahi gaya.
                </span>
              </div>
              {lastRun.pulled.conflicts.slice(0, 5).map((c) => (
                <div key={c.entity + c.id} style={{ fontSize: 12.5, color: 'var(--ink-3)', lineHeight: 1.55 }}>
                  <strong>{c.entity}</strong> · {c.detail}
                </div>
              ))}
              <span className="hint">Poora record audit log me hai.</span>
            </div>
          </div>
        )}

        {lastRun && !lastRun.error && lastRun.pulled && (
          <div className="notice info">
            <Info />
            <span>
              {lastRun.pushed.sent} bheji · {lastRun.pushed.duplicates} pehle se thi ·
              {' '}{lastRun.pulled.transactionsAdded} nayi aayi
            </span>
          </div>
        )}

        <div className="notice">
          <Alert />
          <span>
            Sync ka matlab backup nahi hai. JSON backup alag se banaiye — wahi
            file aapke apne haath me rehti hai.
          </span>
        </div>
      </div>
    </Sheet>
  )
}

function SyncStat ({ label, value, tint }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
      <span style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>{label}</span>
      <span style={{
        fontSize: 15.5, fontWeight: 700, color: tint || 'var(--ink-1)',
        fontVariantNumeric: 'tabular-nums'
      }}>{value}</span>
    </div>
  )
}
