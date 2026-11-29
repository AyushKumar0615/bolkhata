/**
 * parser.js — the heart of Bolkhata.
 *
 * Turns one spoken sentence into ledger operations:
 *
 *   "Ramesh ji ke naam 250 likh do"      → credit  ₹250  to Ramesh ji
 *   "Sunita ne 500 diye"                 → payment ₹500  from Sunita
 *   "Imran bhai 120 udhaar, Sunita ne 500 diye"  → two entries at once
 *   "Aaj kitna baaki hai?"               → query: total outstanding
 *   "Ramesh ka kitna baaki hai?"         → query: one customer's balance
 *
 * Design notes
 * ------------
 * 1. Rules, not a model. A shop counter is noisy and often offline, and a
 *    round trip to an LLM costs 1-2 seconds on a 3G phone. The rule engine
 *    runs in under a millisecond and works with no network. `llm.js` holds
 *    an optional hook for the cases this misses.
 * 2. Never guess silently. Everything comes back with a confidence and a
 *    `needs` list; the UI reads the entry back aloud and waits for a yes.
 * 3. Payment keywords are checked before credit keywords, because a
 *    repayment sentence often still contains the word "udhaar".
 */

import { extractAmount, normalizeDigits, NUMBER_WORDS } from './numbers.js'
import { matchCustomer, HONORIFICS } from './fuzzy.js'

/* ------------------------------------------------------------------ *
 * Keyword tables
 * ------------------------------------------------------------------ */

// Money came IN — the customer paid the shop. Balance goes down.
const PAYMENT_WORDS = [
  // Hindi / Hinglish
  'diye', 'diya', 'diyaa', 'de diye', 'de diya', 'dediye', 'dedhiye',
  'jama', 'jamaa', 'jma', 'bhar diya', 'bhar diye', 'bhardiya',
  'chukta', 'chuka', 'chukaya', 'chukaye',
  'wapas kiya', 'wapas kar', 'lauta', 'lautaya',
  'mil gaye', 'mil gaya', 'mila', 'mile', 'aa gaye', 'aagaye',
  'kam kar', 'kam karo', 'ghata', 'ghatao', 'kaat', 'kaato',
  'settle', 'paid', 'payment', 'received', 'repaid', 'cleared', 'clear kiya',
  // Kannada
  'kottru', 'kotta', 'kottaru', 'kottidare', 'kotru', 'pavathi', 'kodthare',
  // Tamil
  'kuduthanga', 'kuduthaar', 'kuduthan', 'kuduthaanga', 'kudutha',
  'thandhanga', 'thandhaar', 'kattinaanga', 'katti'
]

// Money went OUT as goods — the shop gave credit. Balance goes up.
const CREDIT_WORDS = [
  // Hindi / Hinglish
  'likh do', 'likh lo', 'likhdo', 'likhlo', 'likh', 'likho', 'likhna',
  'udhaar', 'udhar', 'udaar', 'udhari',
  'ke naam', 'ka naam', 'naam', 'khate', 'khata', 'khaate',
  'chadha', 'chada', 'chadhao', 'chadha do', 'charha',
  'le gaya', 'le gaye', 'le liya', 'liya', 'liye', 'lie',
  'baaki', 'bakaya', 'bakaaya', 'baki',
  'jod do', 'jodo', 'add', 'credit', 'lagao', 'laga do', 'charge',
  // Kannada
  'bareyiri', 'barkoli', 'bareyi', 'baredu', 'saala', 'sala', 'haakri', 'haaki',
  // Tamil
  'ezhudhu', 'ezhuthunga', 'ezhudhunga', 'kadan', 'pottudu', 'podunga'
]

// Turns the sentence into a question instead of an entry.
const QUERY_WORDS = [
  'kitna', 'kitne', 'kitni', 'kitnaa', 'kithna',
  'how much', 'total', 'batao', 'bataao', 'bata', 'dikhao', 'dikha',
  'eshtu', 'eshtu aagide', 'estu', 'yeshtu',
  'evvalavu', 'evlo', 'evalavu',
  'balance', 'summary', 'hisaab', 'hisab'
]

// "Aaj kitna collection hua?" asks about money taken IN today, which is a
// different question from "how much is outstanding" and needs its own answer.
const COLLECTION_WORDS = [
  'collection', 'collect', 'vasooli', 'vasuli', 'wasuli',
  'jama hua', 'jama huaa', 'aaya', 'aaye', 'mila', 'received',
  'sangraha', 'vasool'
]

// Words that scope a question to today.
const TODAY_WORDS = ['aaj', 'today', 'aj', 'indu', 'intru', 'innu']

// Words that are grammar, not names.
const STOPWORDS = new Set([
  'ke', 'ka', 'ki', 'ko', 'ne', 'se', 'me', 'mein', 'par', 'pe', 'aur', 'and',
  'hai', 'hain', 'he', 'tha', 'the', 'thi', 'ho', 'hua', 'hue', 'gaya', 'gaye',
  'bhi', 'to', 'toh', 'ab', 'kal', 'aaj', 'today', 'abhi', 'phir',
  'rupaye', 'rupay', 'rupaiya', 'rupee', 'rupees', 'rs', 'inr', 'paisa', 'paise',
  'ka naam', 'is', 'of', 'for', 'from', 'the', 'a', 'an', 'please', 'plz',
  'wala', 'wale', 'wali', 'vala', 'yaar', 'ok', 'okay', 'haan', 'han', 'ha',
  'mattu', 'marrum', 'yen', 'nan', 'naan',
  'total', 'balance', 'baaki', 'bakaya', 'baki', 'hisaab', 'hisab',
  'kitna', 'kitne', 'kitni', 'batao', 'bataao', 'dikhao',
  'eshtu', 'estu', 'yeshtu', 'evvalavu', 'evlo',
  'how', 'much', 'what', 'kya',
  'collection', 'collect', 'vasooli', 'vasuli', 'wasuli', 'vasool', 'sangraha',
  'aaya', 'aaye', 'received', 'summary', 'report'
])

/* ------------------------------------------------------------------ *
 * Normalisation
 * ------------------------------------------------------------------ */

/**
 * Strip imperative particles before number parsing.
 *
 * This matters more than it looks: "likh do" ends in "do", which is also
 * the Hindi word for 2. Without this, "paanch sau likh do" parses as 502.
 */
function stripImperatives (text) {
  return text
    .replace(/\b(likh|kar|bhej|chadha|charha|laga|jod|add|note)\s+(do|de|lo|dena|dijiye|dijiyega|den)\b/gi, '$1')
    .replace(/\b(de)\s+(do|diya|diye)\b/gi, '$2')
    .replace(/\bkar\s+do\b/gi, '')
}

export function normalize (text) {
  let s = normalizeDigits(String(text || ''))
  s = s.replace(/[₹]/g, ' ')
  s = s.replace(/\/-/g, ' ')
  s = s.replace(/\brs\.?\b/gi, ' ')
  s = stripImperatives(s)
  s = s.replace(/\s+/g, ' ').trim()
  return s
}

/* ------------------------------------------------------------------ *
 * Clause splitting
 * ------------------------------------------------------------------ */

/**
 * "Imran bhai 120 udhaar aur Sunita ne 500 diye" is two entries.
 * Split on separators, but only keep fragments that contain an amount —
 * otherwise "Ramesh aur Suresh ko 100" would split into nonsense.
 */
export function splitClauses (text) {
  const rough = text
    .split(/[,;।]|\s+\baur\b\s+|\s+\band\b\s+|\s+\bmattu\b\s+|\s+\bmarrum\b\s+|\s+\bphir\b\s+/i)
    .map((c) => c.trim())
    .filter(Boolean)

  if (rough.length <= 1) return rough

  // Merge a fragment with no amount into the one before it.
  const merged = []
  for (const frag of rough) {
    const hasAmount = extractAmount(frag) != null
    if (!hasAmount && merged.length) {
      merged[merged.length - 1] += ' ' + frag
    } else {
      merged.push(frag)
    }
  }
  return merged
}

/* ------------------------------------------------------------------ *
 * Intent
 * ------------------------------------------------------------------ */

function containsAny (haystack, needles) {
  const padded = ' ' + haystack.toLowerCase() + ' '
  for (const n of needles) {
    if (n.includes(' ')) {
      if (padded.includes(' ' + n + ' ')) return n
    } else {
      const re = new RegExp(`\\b${n}\\b`, 'i')
      if (re.test(padded)) return n
    }
  }
  return null
}

function isQuery (text) {
  const hit = containsAny(text, QUERY_WORDS)
  if (!hit) return false
  // "250 baaki likh do" is an instruction, not a question — an amount plus a
  // credit verb means the owner is recording, not asking.
  const hasAmount = extractAmount(text) != null
  const hasVerb = containsAny(text, ['likh', 'likho', 'likh do', 'chadha', 'jod do', 'add'])
  if (hasAmount && hasVerb) return false
  return true
}

/* ------------------------------------------------------------------ *
 * Name extraction
 * ------------------------------------------------------------------ */

const ALL_KEYWORDS = [...PAYMENT_WORDS, ...CREDIT_WORDS, ...QUERY_WORDS, ...COLLECTION_WORDS]

/**
 * Whatever is left after removing amounts, keywords and grammar is the name.
 * Honorifics are kept, because "Imran bhai" is how the owner thinks of him
 * and reading it back that way sounds natural.
 */
export function extractName (clause) {
  let s = ' ' + clause.toLowerCase() + ' '

  // Remove multi-word keywords first so their parts don't survive.
  const sorted = [...ALL_KEYWORDS].sort((a, b) => b.length - a.length)
  for (const kw of sorted) {
    const re = kw.includes(' ')
      ? new RegExp(`\\s${escapeRe(kw)}\\s`, 'gi')
      : new RegExp(`\\b${escapeRe(kw)}\\b`, 'gi')
    s = s.replace(re, ' ')
  }

  const tokens = s
    .replace(/[^a-zऀ-ॿಀ-೿஀-௿\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !STOPWORDS.has(t))
    .filter((t) => !NUMBER_WORDS.has(t))

  // Keep at most three tokens — "Ramesh ji" or "Imran bhai Qureshi".
  const nameTokens = tokens.slice(0, 3)
  if (!nameTokens.length) return ''

  // All honorifics and no actual name is not a name.
  if (nameTokens.every((t) => HONORIFICS.has(t))) return ''

  return nameTokens.map(titleCase).join(' ')
}

function titleCase (t) {
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function escapeRe (s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/* ------------------------------------------------------------------ *
 * Main entry point
 * ------------------------------------------------------------------ */

/**
 * @param {string} utterance  raw ASR transcript
 * @param {object} opts       { customers: Customer[] }
 * @returns {ParseResult}
 */
export function parseUtterance (utterance, { customers = [] } = {}) {
  const raw = String(utterance || '').trim()
  const text = normalize(raw)

  if (!text) {
    return { intent: 'unknown', raw, entries: [], query: null, needs: ['empty'] }
  }

  /* ---- Question? ---- */
  if (isQuery(text)) {
    // "Aaj kitna collection hua?" — money taken in, not money owed.
    if (containsAny(text, COLLECTION_WORDS)) {
      return {
        intent: 'query',
        raw,
        entries: [],
        query: { kind: 'collection_today', scope: containsAny(text, TODAY_WORDS) ? 'today' : 'today' },
        needs: []
      }
    }
    const spokenName = extractName(text)
    if (spokenName) {
      const { match, candidates } = matchCustomer(spokenName, customers)
      if (match) {
        return {
          intent: 'query',
          raw,
          entries: [],
          query: { kind: 'customer_balance', customerId: match.id, name: match.name },
          needs: []
        }
      }
      // Name we don't know — fall through to the shop total rather than
      // inventing a customer, but say so.
      return {
        intent: 'query',
        raw,
        entries: [],
        query: { kind: 'total_outstanding', unknownName: spokenName, candidates },
        needs: candidates.length ? ['ambiguous_name'] : []
      }
    }
    return {
      intent: 'query',
      raw,
      entries: [],
      query: { kind: 'total_outstanding' },
      needs: []
    }
  }

  /* ---- Otherwise, one or more ledger entries ---- */
  const clauses = splitClauses(text)
  const entries = []

  for (const clause of clauses) {
    const entry = parseClause(clause, customers)
    if (entry) entries.push(entry)
  }

  if (!entries.length) {
    return {
      intent: 'unknown',
      raw,
      entries: [],
      query: null,
      needs: [extractAmount(text) ? 'name' : 'amount']
    }
  }

  return { intent: 'entries', raw, entries, query: null, needs: [] }
}

function parseClause (clause, customers) {
  const amountInfo = extractAmount(clause)
  if (!amountInfo) return null

  // Direction. Payment first — a repayment sentence often still says "udhaar".
  const paymentHit = containsAny(clause, PAYMENT_WORDS)
  const creditHit = containsAny(clause, CREDIT_WORDS)

  let type
  let directionConfidence
  if (paymentHit) {
    type = 'payment'
    directionConfidence = 0.95
  } else if (creditHit) {
    type = 'credit'
    directionConfidence = 0.93
  } else {
    // No verb at all: "Ramesh 200". At a counter that is almost always a new
    // credit sale, but we flag it so the read-back is explicit.
    type = 'credit'
    directionConfidence = 0.6
  }

  const spokenName = extractName(clause)
  const { match, score, candidates } = matchCustomer(spokenName, customers)

  const needs = []
  if (!spokenName) needs.push('name')
  else if (!match) needs.push(candidates.length ? 'ambiguous_name' : 'new_customer')
  if (directionConfidence < 0.7) needs.push('direction')

  const confidence = Math.min(
    amountInfo.confidence,
    directionConfidence,
    match ? Math.max(score, 0.8) : spokenName ? 0.55 : 0.3
  )

  return {
    type,
    amount: amountInfo.amount,
    // Paise is what actually gets stored; rupees stay for display and speech.
    amountPaise: Math.round(amountInfo.amount * 100),
    amountSource: amountInfo.source,
    spokenName,
    customerId: match ? match.id : null,
    customerName: match ? match.name : spokenName,
    candidates: candidates.map((c) => ({ id: c.customer.id, name: c.customer.name, score: c.score })),
    isNewCustomer: !match && !!spokenName,
    confidence: Number(confidence.toFixed(2)),
    needs,
    clause
  }
}
