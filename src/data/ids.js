/**
 * ids.js — re-export of the shared id and name-key helpers.
 *
 * The implementation moved to `shared/ids.js` in 4.0 so the server can derive
 * the same `nameKey` the browser does; otherwise the same customer would
 * dedupe differently on each side.
 */
export * from '../../shared/ids.js'
