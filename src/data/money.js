/**
 * money.js — re-export of the shared money rules.
 *
 * The implementation moved to `shared/money.js` in 4.0 so the server functions
 * in `api/` validate amounts with exactly the same code the browser does. This
 * file stays because sixteen modules import money from here, and a rename that
 * touches sixteen call sites to achieve nothing is a rename worth not doing.
 *
 * `export *` re-exports the real bindings, so `MoneyError` is one class and
 * `instanceof` holds whichever path a module imported it through.
 */
export * from '../../shared/money.js'
