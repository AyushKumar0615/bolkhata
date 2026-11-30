/**
 * client.js — the HTTP side of sync. Knows nothing about IndexedDB.
 *
 * Kept separate from the engine so the engine can be tested against a fake
 * client, and so the one place that talks to the network is small enough to
 * read in a sitting.
 *
 * Errors are classified into two kinds, because the engine has to treat them
 * completely differently:
 *
 *   retryable  — no signal, a timeout, a 5xx. The op is fine; the network is
 *                not. Back off and try again.
 *   permanent  — a 4xx. The server understood and refused. Retrying sends the
 *                identical bytes and gets the identical refusal, so the op
 *                stops and waits for a human.
 *
 * A 401 is permanent but special: the token is wrong or expired, which is not
 * the op's fault, so the engine disables sync rather than blocking every op.
 */

export class SyncHttpError extends Error {
  constructor (message, { status = 0, code = 'network', retryable = true } = {}) {
    super(message)
    this.name = 'SyncHttpError'
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

const TIMEOUT_MS = 15000

function join (base, path) {
  return String(base).replace(/\/+$/, '') + path
}

async function request (config, path, { method = 'GET', body, timeoutMs = TIMEOUT_MS } = {}) {
  const { url, token } = config
  if (!url) throw new SyncHttpError('No server configured', { code: 'not_configured', retryable: false })

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  let res
  try {
    res = await fetch(join(url, path), {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller ? controller.signal : undefined
    })
  } catch (err) {
    // Offline, DNS failure, abort. All retryable: the write is still queued.
    throw new SyncHttpError(err?.name === 'AbortError' ? 'The server did not answer in time' : 'Could not reach the server', {
      code: 'network', retryable: true
    })
  } finally {
    if (timer) clearTimeout(timer)
  }

  let payload = null
  try { payload = await res.json() } catch { /* a body we cannot read is handled below */ }

  if (res.ok) return payload ?? {}

  const code = payload?.error?.code || `http_${res.status}`
  const message = payload?.error?.message || `The server answered ${res.status}`

  if (res.status === 401 || res.status === 403) {
    throw new SyncHttpError(message, { status: res.status, code, retryable: false })
  }
  if (res.status === 503 && code === 'sync_not_configured') {
    throw new SyncHttpError(message, { status: 503, code, retryable: false })
  }
  // 4xx: the op is wrong. 5xx and everything else: the server is having a bad
  // day and the same bytes may well succeed later.
  throw new SyncHttpError(message, {
    status: res.status, code, retryable: res.status >= 500 || res.status === 429
  })
}

export function createClient (config) {
  return {
    health: () => request(config, '/api/health'),
    listCustomers: () => request(config, '/api/customers'),
    listTransactions: (since = 0) => request(config, `/api/transactions?since=${Number(since) || 0}`),
    createCustomer: (payload) => request(config, '/api/customers', { method: 'POST', body: payload }),
    updateCustomer: (id, payload) => request(config, `/api/customers?id=${encodeURIComponent(id)}`, { method: 'PATCH', body: payload }),
    createTransaction: (payload) => request(config, '/api/transactions', { method: 'POST', body: payload }),
    createRepayment: (payload) => request(config, '/api/repayments', { method: 'POST', body: payload }),
    reverseTransaction: (id, payload) => request(config, `/api/repayments?reverse=${encodeURIComponent(id)}`, { method: 'POST', body: payload })
  }
}
