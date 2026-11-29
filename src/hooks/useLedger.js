import { useSyncExternalStore, useMemo } from 'react'
import { Ledger } from '../data/ledger.js'

/**
 * One Ledger instance for the whole app.
 *
 * `useSyncExternalStore` rather than React state because the ledger is the
 * source of truth and several screens read it at once; this keeps every
 * subscriber on the same version with no prop drilling.
 */
export const ledger = new Ledger()

const subscribe = (cb) => ledger.subscribe(cb)
const getSnapshot = () => ledger.version || 0

export function useLedger () {
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return ledger
}

/** Recompute derived views only when the ledger actually changes. */
export function useLedgerView (selector) {
  const version = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return useMemo(() => selector(ledger), [version, selector])
}
