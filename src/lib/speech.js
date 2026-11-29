/**
 * speech.js — thin wrapper over the browser's Web Speech API.
 *
 * Two jobs:
 *   listen()  — speech to text, code-mixed, language-tagged
 *   speak()   — text to speech for the read-back, which is the safety net
 *               for owners who can't easily read the screen
 *
 * Both degrade gracefully: if the browser has no support (Firefox has no
 * SpeechRecognition), the UI falls back to typing and says so plainly
 * rather than looking broken.
 */

export const LANGUAGES = [
  { code: 'hi-IN', label: 'हिंदी', english: 'Hindi', short: 'हि' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ', english: 'Kannada', short: 'ಕ' },
  { code: 'ta-IN', label: 'தமிழ்', english: 'Tamil', short: 'த' },
  { code: 'en-IN', label: 'English', english: 'English', short: 'En' }
]

const SpeechRecognition =
  typeof window !== 'undefined'
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null

export const sttSupported = !!SpeechRecognition
export const ttsSupported =
  typeof window !== 'undefined' && 'speechSynthesis' in window

/**
 * Start listening. Returns a handle with .stop() and .abort().
 *
 * We use interim results so the owner sees words appear as they speak —
 * at a counter, silent dead air for two seconds feels like a hang.
 */
export function listen ({ lang = 'hi-IN', onPartial, onResult, onError, onEnd } = {}) {
  if (!SpeechRecognition) {
    onError?.({ code: 'unsupported', message: 'Speech recognition not available in this browser' })
    return { stop () {}, abort () {} }
  }

  const recognition = new SpeechRecognition()
  recognition.lang = lang
  recognition.continuous = false
  recognition.interimResults = true
  recognition.maxAlternatives = 3

  let finalText = ''
  let alternatives = []
  let settled = false

  recognition.onresult = (event) => {
    let interim = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i]
      if (result.isFinal) {
        finalText += result[0].transcript
        // Keep the alternates — useful when the top guess has a garbled name.
        alternatives = Array.from(result).map((r) => r.transcript.trim()).filter(Boolean)
      } else {
        interim += result[0].transcript
      }
    }
    if (interim) onPartial?.(interim)
    if (finalText) onPartial?.(finalText)
  }

  recognition.onerror = (event) => {
    const map = {
      'no-speech': 'Kuch sunai nahi diya — phir se boliye',
      'audio-capture': 'Mic nahi mila. Check your microphone.',
      'not-allowed': 'Mic permission chahiye. Allow microphone access.',
      network: 'Network chahiye speech ke liye.'
    }
    onError?.({ code: event.error, message: map[event.error] || event.error })
  }

  recognition.onend = () => {
    if (settled) return
    settled = true
    const text = finalText.trim()
    if (text) onResult?.({ text, alternatives })
    onEnd?.()
  }

  try {
    recognition.start()
  } catch (err) {
    onError?.({ code: 'start-failed', message: String(err?.message || err) })
  }

  return {
    stop () { try { recognition.stop() } catch (_) {} },
    abort () { settled = true; try { recognition.abort() } catch (_) {} }
  }
}

/* ------------------------------------------------------------------ *
 * Text to speech
 * ------------------------------------------------------------------ */

let voicesCache = []

function loadVoices () {
  if (!ttsSupported) return []
  const v = window.speechSynthesis.getVoices()
  if (v.length) voicesCache = v
  return voicesCache
}

if (ttsSupported) {
  loadVoices()
  window.speechSynthesis.onvoiceschanged = loadVoices
}

/** Pick the closest voice for a language, falling back to any Indian voice. */
function pickVoice (lang) {
  const voices = loadVoices()
  if (!voices.length) return null
  return (
    voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang?.replace('_', '-') === lang) ||
    voices.find((v) => v.lang?.startsWith(lang.split('-')[0])) ||
    voices.find((v) => v.lang?.endsWith('-IN')) ||
    null
  )
}

/**
 * Speak text aloud. Resolves when finished (or immediately if unsupported),
 * so the caller can chain "read back, then start listening for yes/no".
 */
export function speak (text, { lang = 'hi-IN', rate = 0.95, onEnd } = {}) {
  return new Promise((resolve) => {
    if (!ttsSupported || !text) {
      onEnd?.()
      resolve(false)
      return
    }
    try {
      window.speechSynthesis.cancel()
      const utter = new SpeechSynthesisUtterance(text)
      utter.lang = lang
      // Slightly slow — amounts and names need to land clearly over counter noise.
      utter.rate = rate
      utter.pitch = 1
      utter.volume = 1
      const voice = pickVoice(lang)
      if (voice) utter.voice = voice
      utter.onend = () => { onEnd?.(); resolve(true) }
      utter.onerror = () => { onEnd?.(); resolve(false) }
      window.speechSynthesis.speak(utter)
    } catch (_) {
      onEnd?.()
      resolve(false)
    }
  })
}

export function stopSpeaking () {
  if (ttsSupported) {
    try { window.speechSynthesis.cancel() } catch (_) {}
  }
}

/* ------------------------------------------------------------------ *
 * Yes / no detection for hands-free confirmation
 * ------------------------------------------------------------------ */

const YES = ['haan', 'han', 'ha', 'haa', 'yes', 'ok', 'okay', 'thik', 'theek', 'sahi',
  'right', 'correct', 'bilkul', 'hudu', 'howdu', 'sari', 'aama', 'aamaam']
const NO = ['nahi', 'nahin', 'na', 'no', 'galat', 'cancel', 'wrong', 'ruko', 'rehne do',
  'illa', 'beda', 'venam', 'illai']

// "ji" means yes on its own, but it is also an honorific — "Ramesh ji ke naam
// 250" must not read as a confirmation. Only count it in a very short reply.
const SHORT_YES = ['ji', 'ji haan', 'hmm', 'hm']

export function detectYesNo (text) {
  const clean = String(text || '').toLowerCase().trim()
  const t = ' ' + clean + ' '
  for (const n of NO) if (t.includes(' ' + n + ' ')) return 'no'
  for (const y of YES) if (t.includes(' ' + y + ' ')) return 'yes'
  const wordCount = clean.split(/\s+/).filter(Boolean).length
  if (wordCount <= 2) {
    for (const y of SHORT_YES) if (t.includes(' ' + y + ' ')) return 'yes'
  }
  return null
}
