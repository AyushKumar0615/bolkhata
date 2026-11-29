/**
 * fuzzy.js — match a spoken name to a customer already in the khata.
 *
 * ASR will not spell names consistently: Ramesh / Rameysh / Ramaish,
 * Sunita / Suneeta / Sunitha. And the owner adds or drops honorifics
 * freely ("Ramesh ji", "Ramesh bhai", just "Ramesh").
 *
 * Getting this wrong means putting a debt on the wrong person's name,
 * which is exactly the trust problem the product exists to fix. So we
 * return candidates and a score, and let the UI ask when it is unsure.
 */

export const HONORIFICS = new Set([
  'ji', 'jee', 'bhai', 'bhaiya', 'bhaisahab', 'sahab', 'saab', 'sir', 'madam',
  'didi', 'behen', 'behn', 'aunty', 'anty', 'uncle', 'chacha', 'chachi',
  'mama', 'mami', 'tai', 'kaka', 'kaki',
  'anna', 'akka', 'amma', 'appa', 'ayya', 'avre', 'avara', 'sar',
  'thatha', 'patti', 'anne', 'akkā'
])

/** Collapse spelling variation that ASR introduces in transliterated names. */
export function phoneticKey (name) {
  let s = String(name).toLowerCase().trim()
  s = s.replace(/[^a-z\s]/g, '')
  // Long vowels written two ways.
  s = s.replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/ii+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/uu+/g, 'u')
    .replace(/ai/g, 'e')
    .replace(/ay/g, 'e')
    .replace(/ey/g, 'e')
  // Consonants that swap in transliteration.
  s = s.replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/ph/g, 'f')
    .replace(/v/g, 'w')
    .replace(/z/g, 'j')
    .replace(/ks/g, 'x')
  // Trailing vowels are unreliable ("Sunita" vs "Sunitha" vs "Sunit").
  s = s.replace(/[aeiou]+$/g, '')
  // Collapse doubles.
  s = s.replace(/(.)\1+/g, '$1')
  return s
}

/** Drop honorifics so "Ramesh ji" and "Ramesh" compare as the same person. */
export function stripHonorifics (name) {
  const tokens = String(name)
    .toLowerCase()
    .replace(/[^a-zऀ-ॿಀ-೿஀-௿\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !HONORIFICS.has(t))
  return tokens.join(' ').trim()
}

/** Classic Levenshtein, iterative, two-row. */
export function levenshtein (a, b) {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  const curr = new Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    prev = curr.slice()
  }
  return prev[b.length]
}

/** 0..1 similarity between two names, honorifics and spelling normalised away. */
export function nameSimilarity (spoken, stored) {
  const a = stripHonorifics(spoken)
  const b = stripHonorifics(stored)
  if (!a || !b) return 0
  if (a === b) return 1

  const ka = phoneticKey(a)
  const kb = phoneticKey(b)
  if (ka && ka === kb) return 0.96

  // Compare whole strings.
  const whole = 1 - levenshtein(a, b) / Math.max(a.length, b.length)
  const phon = ka && kb ? 1 - levenshtein(ka, kb) / Math.max(ka.length, kb.length) : 0

  // Compare best token pair too, so "Imran bhai Qureshi" still matches "Imran".
  const ta = a.split(' ')
  const tb = b.split(' ')
  let bestToken = 0
  for (const x of ta) {
    for (const y of tb) {
      if (!x || !y) continue
      const kx = phoneticKey(x)
      const ky = phoneticKey(y)
      const sim = Math.max(
        1 - levenshtein(x, y) / Math.max(x.length, y.length),
        kx && ky ? 1 - levenshtein(kx, ky) / Math.max(kx.length, ky.length) : 0
      )
      if (sim > bestToken) bestToken = sim
    }
  }

  return Math.max(whole, phon * 0.97, bestToken * 0.93)
}

export const MATCH_ACCEPT = 0.78 // confident enough to name the customer
export const MATCH_SUGGEST = 0.55 // worth offering as a choice

/**
 * Match a spoken name against the customer list.
 * Returns { match, score, candidates } — match is null when unsure, and
 * candidates holds everyone worth showing the owner as a choice.
 */
export function matchCustomer (spokenName, customers) {
  if (!spokenName || !customers?.length) {
    return { match: null, score: 0, candidates: [] }
  }
  const scored = customers
    .map((c) => ({ customer: c, score: nameSimilarity(spokenName, c.name) }))
    .sort((x, y) => y.score - x.score)

  const top = scored[0]
  const runnerUp = scored[1]
  const candidates = scored.filter((s) => s.score >= MATCH_SUGGEST).slice(0, 4)

  // Two names that score almost the same is an ambiguity, not a match.
  const tooClose = runnerUp && top.score - runnerUp.score < 0.08 && runnerUp.score >= MATCH_SUGGEST

  if (top.score >= MATCH_ACCEPT && !tooClose) {
    return { match: top.customer, score: top.score, candidates }
  }
  return { match: null, score: top.score, candidates }
}
