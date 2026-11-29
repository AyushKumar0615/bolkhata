/** Presentation helpers. Nothing here touches stored data. */

import { formatPaise } from '../data/money.js'

export { formatPaise }

/** Amount with the ₹ sized down, for hero numbers. */
export function splitAmount (paise) {
  const text = formatPaise(paise)
  return { symbol: '₹', value: text.replace('₹', '') }
}

export function relativeDay (ts, lang = 'hi-IN') {
  const that = new Date(ts); that.setHours(0, 0, 0, 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = Math.round((today - that) / 86400000)

  const words = {
    'hi-IN': { 0: 'आज', 1: 'कल', 2: 'परसों' },
    'kn-IN': { 0: 'ಇಂದು', 1: 'ನಿನ್ನೆ', 2: 'ಮೊನ್ನೆ' },
    'ta-IN': { 0: 'இன்று', 1: 'நேற்று', 2: 'முந்தாநாள்' },
    'en-IN': { 0: 'Today', 1: 'Yesterday', 2: '2 days ago' }
  }[lang] || { 0: 'Today', 1: 'Yesterday', 2: '2 days ago' }

  if (diff in words) return words[diff]
  if (diff < 0) return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

export function clockTime (ts) {
  return new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
}

export function shortDate (ts) {
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

export function weekdayShort (ts) {
  return new Date(ts).toLocaleDateString('en-IN', { weekday: 'narrow' })
}

export function initials (name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

/**
 * Stable colour per name, from a palette picked for contrast against white
 * text. Same customer is always the same colour, so the owner recognises
 * them before reading the name.
 */
const AVATAR = ['#1d3f8f', '#0f6b52', '#8a4b00', '#7b2d8e', '#9c2a2a', '#1f5e7a', '#4a4ba8', '#6b5200']
export function avatarColor (name) {
  let h = 0
  const s = String(name || '')
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return AVATAR[h % AVATAR.length]
}

/** Group transactions under date headings for a history list. */
export function groupByDay (transactions, lang) {
  const groups = new Map()
  for (const t of transactions) {
    const d = new Date(t.at); d.setHours(0, 0, 0, 0)
    const key = d.getTime()
    if (!groups.has(key)) groups.set(key, { dayStart: key, label: relativeDay(key, lang), items: [] })
    groups.get(key).items.push(t)
  }
  return [...groups.values()].sort((a, b) => b.dayStart - a.dayStart)
}
