/**
 * clock.js — a date the UI can trust to still be today.
 *
 * The dashboard used to compute its greeting and its date once, in a `useMemo`
 * keyed on the language (and on nothing at all, for the date). That is fine for
 * a page you open and close. It is wrong for a shop counter, where the app sits
 * open from morning till close: the greeting stayed "Suprabhat" into the
 * evening, and a phone left open past midnight showed yesterday's date on a
 * ledger — the one screen where the wrong date is actively misleading.
 *
 * The hook below re-renders only when something a human would notice has
 * actually changed: the part of day, or the calendar day. A minute tick that
 * produced no visible change is swallowed.
 */

import { useState, useEffect } from 'react'

/** Which greeting a given hour gets. Pure, so the boundaries can be tested. */
export function greetKeyFor (hour) {
  if (hour < 5) return 'night'
  if (hour < 12) return 'morning'
  if (hour < 17) return 'afternoon'
  if (hour < 21) return 'evening'
  return 'night'
}

/** A value that changes exactly when the visible date or greeting would. */
export function stampOf (date = new Date()) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}:${greetKeyFor(date.getHours())}`
}

/**
 * The current time, refreshed when it would change what is on screen.
 *
 * Also refreshed on focus and on becoming visible again, which is the case that
 * actually bites: the owner locks the phone at night and opens it next morning,
 * and no timer fired meanwhile because the tab was frozen.
 */
export function useNow () {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let stamp = stampOf(now)
    const check = () => {
      const next = new Date()
      const nextStamp = stampOf(next)
      if (nextStamp !== stamp) {
        stamp = nextStamp
        setNow(next)
      }
    }
    // A minute is well inside the smallest thing we display (the hour band),
    // and costs nothing when the stamp has not moved.
    const id = setInterval(check, 60000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
    // Deliberately empty: the effect manages its own comparison, so it never
    // needs re-subscribing, and re-subscribing on every tick would leak timers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return now
}

/**
 * The long date, in the user's own language.
 *
 * Was pinned to 'en-IN', so a shopkeeper who had chosen Kannada still read
 * "Monday, 30 November". Falls back to en-IN if a platform lacks the locale
 * data rather than throwing, because a missing date is worse than an English one.
 */
export function longDate (date, lang = 'hi-IN') {
  const opts = { weekday: 'long', day: 'numeric', month: 'long' }
  try {
    return date.toLocaleDateString(lang, opts)
  } catch {
    return date.toLocaleDateString('en-IN', opts)
  }
}
