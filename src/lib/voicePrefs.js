/**
 * voicePrefs.js — the two voice toggles, in their own module.
 *
 * These live here rather than in SettingsScreen because App.jsx reads them on
 * every saved entry, and a named import from the settings screen would pull
 * that whole screen — the largest in the app — into the first chunk, which
 * defeats lazy-loading it.
 *
 * localStorage rather than IndexedDB on purpose: these are device preferences,
 * not ledger data, and reading them has to be synchronous because it happens
 * mid-utterance while deciding whether to speak.
 */

const KEY = 'bolkhata.voicePrefs'

export const DEFAULTS = Object.freeze({ readBack: true, handsFree: true, rate: 0.95 })

export function readVoicePrefs () {
  try {
    const raw = localStorage.getItem(KEY)
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) }
  } catch {
    // A blocked or full localStorage must not stop the app reading back an
    // amount; the defaults are the safe answer.
    return { ...DEFAULTS }
  }
}

export function writeVoicePrefs (next) {
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* nothing to do */ }
  return next
}

/** Kept as a function rather than a value: the prefs change while the app runs. */
export const getVoicePrefs = () => readVoicePrefs()
