import { useState, useEffect, useRef } from 'react'
import { formatPaise } from '../data/money.js'

/**
 * Shared presentational pieces. Deliberately small and unopinionated —
 * everything financial still comes from the data layer.
 */

/**
 * Count a rupee figure up to its value.
 * Skipped entirely under prefers-reduced-motion, and on the first paint of
 * a value that is already settled, so numbers never animate when the user
 * is just navigating back to a screen.
 */
export function AnimatedAmount ({ paise, className = '', duration = 620, withSymbol = true }) {
  const [shown, setShown] = useState(paise)
  const fromRef = useRef(paise)
  const rafRef = useRef(0)

  useEffect(() => {
    const reduced = typeof matchMedia !== 'undefined' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = fromRef.current
    const to = paise

    if (reduced || from === to) {
      fromRef.current = to
      setShown(to)
      return
    }

    const start = performance.now()
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration)
      // ease-out cubic: fast first, settles gently on the real number
      const eased = 1 - Math.pow(1 - t, 3)
      setShown(Math.round(from + (to - from) * eased))
      if (t < 1) rafRef.current = requestAnimationFrame(step)
      else fromRef.current = to
    }
    rafRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafRef.current)
  }, [paise, duration])

  const text = formatPaise(shown, { withSymbol: false })
  return (
    <span className={`num ${className}`}>
      {withSymbol && <span className="cur">₹</span>}{text}
    </span>
  )
}

export function Skeleton ({ h = 16, w = '100%', r = 10, style }) {
  return <div className="skeleton" style={{ height: h, width: w, borderRadius: r, ...style }} />
}

export function EmptyState ({ icon: Icon, title, body, action }) {
  return (
    <div className="empty">
      {Icon && <div className="empty-mark"><Icon /></div>}
      <h3>{title}</h3>
      {body && <p>{body}</p>}
      {action}
    </div>
  )
}

/** Stacked bar chart of credit vs repayment per day. */
export function TrendBars ({ series, labelFor, highlightToday = true }) {
  const peak = Math.max(1, ...series.map((d) => Math.max(d.givenPaise, d.collectedPaise)))
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)

  return (
    <>
      <div className="bars" role="img" aria-label="Credit given and payments received per day">
        {series.map((d) => (
          <div
            className="bar-col"
            key={d.dayStart}
            title={`${labelFor(d.dayStart)} — ${formatPaise(d.givenPaise)} udhaar, ${formatPaise(d.collectedPaise)} jama`}
          >
            <div className="bar credit" style={{ height: `${(d.givenPaise / peak) * 46}%` }} />
            <div className="bar payment" style={{ height: `${(d.collectedPaise / peak) * 46}%` }} />
          </div>
        ))}
      </div>
      <div className="bar-labels">
        {series.map((d) => (
          <div
            className={`bar-label${highlightToday && d.dayStart === todayStart.getTime() ? ' on' : ''}`}
            key={d.dayStart}
          >
            {labelFor(d.dayStart)}
          </div>
        ))}
      </div>
    </>
  )
}

export function Legend ({ items }) {
  return (
    <div className="legend">
      {items.map((it) => (
        <span key={it.label}><i style={{ background: it.color }} />{it.label}</span>
      ))}
    </div>
  )
}

/** Proportional credit-vs-repayment bar. Returns null when there is nothing. */
export function SplitBar ({ givenPaise, collectedPaise }) {
  const total = givenPaise + collectedPaise
  if (total === 0) return null
  return (
    <div className="split-bar" role="img"
      aria-label={`${formatPaise(givenPaise)} credit given, ${formatPaise(collectedPaise)} collected`}>
      <i style={{ width: `${(givenPaise / total) * 100}%`, background: 'var(--clay-500)' }} />
      <i style={{ width: `${(collectedPaise / total) * 100}%`, background: 'var(--emerald-500)' }} />
    </div>
  )
}

/** Brief tick shown after a successful save. */
export function SuccessPop ({ show, icon: Icon }) {
  if (!show) return null
  return (
    <div className="success-pop" aria-hidden="true">
      <div className="success-mark"><Icon /></div>
    </div>
  )
}
