/**
 * numbers.js — turn spoken amounts into integers.
 *
 * Shopkeepers say amounts three different ways in the same breath:
 *   "250"            → digits, sometimes in Devanagari/Kannada/Tamil script
 *   "dhai sau"       → 250  (fractional multiplier)
 *   "paanch sau das" → 510  (scale words that add and multiply)
 *
 * We handle all three. Digits win when both appear, because ASR is far more
 * reliable on digits than on transliterated number words.
 */

// Indic digit blocks → ASCII. ASR often returns these for hi-IN / kn-IN / ta-IN.
const DIGIT_MAP = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
  '೦': '0', '೧': '1', '೨': '2', '೩': '3', '೪': '4',
  '೫': '5', '೬': '6', '೭': '7', '೮': '8', '೯': '9',
  '௦': '0', '௧': '1', '௨': '2', '௩': '3', '௪': '4',
  '௫': '5', '௬': '6', '௭': '7', '௮': '8', '௯': '9'
}

export function normalizeDigits (text) {
  return String(text).replace(/[०-९೦-೯௦-௯]/g, (d) => DIGIT_MAP[d] || d)
}

// Units 0-9 and the irregular teens/tens that actually get spoken at a counter.
// This is deliberately not an exhaustive 1-100 table: ASR rarely returns
// "satattar" cleanly, and shopkeepers say the digits for odd amounts anyway.
const UNITS = {
  // Hindi / Hinglish
  zero: 0, shunya: 0, sifar: 0,
  ek: 1, eak: 1, one: 1,
  do: 2, two: 2,
  teen: 3, tin: 3, three: 3,
  char: 4, chaar: 4, four: 4,
  paanch: 5, panch: 5, paach: 5, five: 5,
  chhe: 6, che: 6, chah: 6, six: 6,
  saat: 7, sat: 7, seven: 7,
  aath: 8, ath: 8, eight: 8,
  nau: 9, no: 9, nine: 9,
  das: 10, dus: 10, ten: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15,
  solah: 16, satrah: 17, atharah: 18, unnis: 19,
  bees: 20, bis: 20, twenty: 20,
  tees: 30, this: 30, thirty: 30,
  chalis: 40, chalees: 40, forty: 40,
  pachas: 50, pachaas: 50, pachhas: 50, fifty: 50,
  saath: 60, sixty: 60,
  sattar: 70, seventy: 70,
  assi: 80, assee: 80, eighty: 80,
  nabbe: 90, ninety: 90,
  // Kannada
  ondu: 1, eradu: 2, mooru: 3, nalku: 4, aidu: 5,
  aaru: 6, elu: 7, entu: 8, ombattu: 9, hattu: 10,
  ippattu: 20, muvattu: 30, nalvattu: 40, aivattu: 50,
  // Tamil
  onnu: 1, rendu: 2, moonu: 3, naalu: 4, anju: 5,
  aaru_ta: 6, ezhu: 7, ettu: 8, onbadhu: 9, pathu: 10,
  irubadhu: 20, muppadhu: 30, naarpadhu: 40, ambadhu: 50
}

// Multipliers. Hindi "sau/hazaar", Kannada "nooru/savira", Tamil "nooru/aayiram".
const SCALES = {
  sau: 100, so: 100, hundred: 100, nooru: 100, nuru: 100,
  hazaar: 1000, hazar: 1000, hajaar: 1000, thousand: 1000,
  savira: 1000, saavira: 1000, aayiram: 1000, ayiram: 1000,
  lakh: 100000, lac: 100000, laksha: 100000
}

// Fractional multipliers — very common for money, never for counting.
// "dhai sau" = 250, "dedh hazaar" = 1500, "sawa sau" = 125.
const FRACTIONS = {
  adha: 0.5, aadha: 0.5, half: 0.5,
  dedh: 1.5, derh: 1.5, deed: 1.5,
  dhai: 2.5, dhaai: 2.5, adhai: 2.5,
  sawa: 1.25, sava: 1.25,
  paune: 0.75, pone: 0.75
}

export const NUMBER_WORDS = new Set([
  ...Object.keys(UNITS),
  ...Object.keys(SCALES),
  ...Object.keys(FRACTIONS)
])

/**
 * Pull a rupee amount out of a clause.
 * Returns { amount, source: 'digits'|'words', confidence } or null.
 */
export function extractAmount (clause) {
  const text = normalizeDigits(clause)

  // --- 1. Digits -------------------------------------------------------
  // Strip thousands separators ("2,500"), currency marks and "/-" suffixes.
  const digitMatches = text.match(/\d[\d,]*(?:\.\d+)?/g)
  if (digitMatches && digitMatches.length) {
    // Ignore things that look like phone numbers rather than amounts.
    const candidates = digitMatches
      .map((m) => m.replace(/,/g, ''))
      .filter((m) => m.replace('.', '').length <= 7)
    if (candidates.length) {
      let value = parseFloat(candidates[0])
      // "2 hazaar" / "5 sau" — a digit followed by a scale word.
      const scaleAfter = text.match(
        new RegExp(
          `${candidates[0].replace('.', '\\.')}\\s*(${Object.keys(SCALES).join('|')})\\b`,
          'i'
        )
      )
      if (scaleAfter) value = value * SCALES[scaleAfter[1].toLowerCase()]
      if (value > 0) {
        return { amount: Math.round(value), source: 'digits', confidence: 0.97 }
      }
    }
  }

  // --- 2. Number words -------------------------------------------------
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)

  // Find the longest contiguous run of number words and evaluate it.
  let bestRun = null
  let run = []
  const flush = () => {
    if (run.length && (!bestRun || run.length > bestRun.length)) bestRun = run.slice()
    run = []
  }
  for (const t of tokens) {
    if (NUMBER_WORDS.has(t)) run.push(t)
    else flush()
  }
  flush()

  if (!bestRun) return null

  const amount = evaluateNumberRun(bestRun)
  if (amount == null || amount <= 0) return null

  // Word-based amounts are shakier than digits, so the UI confirms harder.
  return { amount: Math.round(amount), source: 'words', confidence: 0.8 }
}

/**
 * Evaluate a run of number words.
 * "paanch sau das"  → 5*100 + 10        = 510
 * "dhai sau"        → 2.5*100           = 250
 * "do hazaar paanch sau" → 2*1000 + 5*100 = 2500
 */
export function evaluateNumberRun (tokens) {
  let total = 0
  let current = 0
  let pendingFraction = null
  let sawAnything = false

  for (const t of tokens) {
    if (t in FRACTIONS) {
      pendingFraction = FRACTIONS[t]
      sawAnything = true
      continue
    }
    if (t in SCALES) {
      const scale = SCALES[t]
      let base
      if (pendingFraction != null) {
        base = pendingFraction
        pendingFraction = null
      } else {
        base = current === 0 ? 1 : current
      }
      total += base * scale
      current = 0
      sawAnything = true
      continue
    }
    if (t in UNITS) {
      // "pachas" after a scale ("do sau pachas") adds on.
      current += UNITS[t]
      sawAnything = true
    }
  }

  // A fraction with no scale after it ("dedh" alone) is not a rupee amount.
  if (pendingFraction != null && total === 0 && current === 0) return null

  total += current
  return sawAnything && total > 0 ? total : null
}
