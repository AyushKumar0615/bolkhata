import { useEffect, useRef } from 'react'
import { X } from './icons.jsx'

/**
 * Bottom sheet. Handles the things that are easy to forget and obvious when
 * missing: Escape closes it, focus moves inside, the page behind stops
 * scrolling, and tapping the backdrop dismisses.
 */
export default function Sheet ({ title, onClose, children, footer, labelledBy }) {
  const ref = useRef(null)

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ref.current?.querySelector('input, button, select, textarea')?.focus?.()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="grip" aria-hidden="true" />
        {title && (
          <div className="sheet-head">
            <h2 id={labelledBy}>{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X />
            </button>
          </div>
        )}
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  )
}
