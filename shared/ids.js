/**
 * shared/ids.js — id generation and name normalisation keys.
 *
 * Shared between the browser app and the server functions in `api/` so an id
 * minted on one side means the same thing on the other, and so a customer name
 * resolves to one record whichever side wrote it. Uses only the `crypto`
 * global, which both browsers and Node 19+ provide.
 */

/** RFC4122-ish v4, using crypto when available. */
export function uuid () {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const b = crypto.getRandomValues(new Uint8Array(16))
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export const newId = (prefix) => `${prefix}_${uuid()}`

/**
 * Stable key for a customer name, so "Ramesh ji" and "ramesh  ji" are one
 * record. Deliberately *not* the fuzzy phonetic key — that one is for
 * matching speech, where being generous is right. This one decides record
 * identity, where being generous would silently merge two real people.
 */
export function nameKey (name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\s+/g, ' ')
    .trim()
}
