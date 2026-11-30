/**
 * http.js — the one place an API function turns into an HTTP response.
 *
 * Every endpoint in `api/` is wrapped in `handler()`. That buys three things:
 *
 *  - Errors are mapped centrally. A `ValidationError` becomes 400 with its own
 *    code, a `ServiceError` becomes whatever status it carries, and anything
 *    else becomes a 500 whose body says nothing about the stack. An endpoint
 *    that forgets a try/catch still cannot leak an internal message.
 *  - Method routing is declarative, so a GET against a write-only endpoint is
 *    405 with an `Allow` header instead of running the write.
 *  - JSON parsing is uniform, including the case Vercel hands us a raw string.
 *
 * Deliberately no CORS allowance for arbitrary origins: the browser app is
 * served from the same deployment, so same-origin is all that is needed, and a
 * wildcard would let any page on the internet spend a leaked device token.
 */

export class ServiceError extends Error {
  constructor (message, code, status = 400, extra = null) {
    super(message)
    this.name = 'ServiceError'
    this.code = code
    this.status = status
    this.extra = extra
  }
}

const MAX_BODY_BYTES = 256 * 1024

function readJsonBody (req) {
  // Vercel parses application/json for us, but a client that sends no
  // content-type, or a local test harness, hands us a string or a stream.
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body)
  if (typeof req.body === 'string') return Promise.resolve(parseOrThrow(req.body))
  if (Buffer.isBuffer(req.body)) return Promise.resolve(parseOrThrow(req.body.toString('utf8')))

  return new Promise((resolve, reject) => {
    let raw = ''
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new ServiceError('Request body is too large', 'body_too_large', 413))
        req.destroy()
        return
      }
      raw += chunk
    })
    req.on('end', () => {
      try { resolve(parseOrThrow(raw)) } catch (err) { reject(err) }
    })
    req.on('error', () => reject(new ServiceError('Could not read request body', 'body_unreadable', 400)))
  })
}

function parseOrThrow (raw) {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ServiceError('Request body must be a JSON object', 'body_not_object', 400)
    }
    return parsed
  } catch (err) {
    if (err instanceof ServiceError) throw err
    throw new ServiceError('Request body is not valid JSON', 'body_invalid_json', 400)
  }
}

function sendJson (res, status, payload) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  // Ledger data is per-device and must never sit in a shared cache.
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(JSON.stringify(payload))
}

/** Map any thrown value onto a response. The only place that decides status. */
export function errorResponse (err) {
  if (err && err.name === 'ValidationError') {
    return { status: 400, body: { ok: false, error: { code: err.code || 'invalid', message: err.message, field: err.field || null } } }
  }
  if (err && err.name === 'ServiceError') {
    return { status: err.status || 400, body: { ok: false, error: { code: err.code || 'error', message: err.message, ...(err.extra ? { detail: err.extra } : {}) } } }
  }
  if (err && err.name === 'MoneyError') {
    return { status: 400, body: { ok: false, error: { code: err.code || 'amount_invalid', message: err.message, field: 'amount' } } }
  }
  // Unknown failure: log it server-side, tell the client nothing specific.
  console.error('[api] unhandled', err && (err.stack || err.message || err))
  return { status: 500, body: { ok: false, error: { code: 'internal', message: 'Something went wrong on the server' } } }
}

/**
 * Wrap a per-method map of functions into a Vercel-style handler.
 *
 *   export default handler({ GET: listThings, POST: createThing })
 *
 * Each function receives `{ req, res, body, query }` and returns the value to
 * serialise, or calls `res.end()` itself and returns undefined.
 */
export function handler (methods, { status = 200 } = {}) {
  const allowed = Object.keys(methods)
  return async function route (req, res) {
    try {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204
        res.setHeader('Allow', allowed.concat('OPTIONS').join(', '))
        res.end()
        return
      }
      const fn = methods[req.method]
      if (!fn) {
        res.setHeader('Allow', allowed.concat('OPTIONS').join(', '))
        sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: `${req.method} is not allowed here` } })
        return
      }

      const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readJsonBody(req)
      const query = req.query || Object.fromEntries(new URL(req.url, 'http://local').searchParams)

      const result = await fn({ req, res, body, query })
      if (res.writableEnded) return
      sendJson(res, result && result.__status ? result.__status : status, { ok: true, ...stripStatus(result) })
    } catch (err) {
      const { status: s, body: b } = errorResponse(err)
      if (!res.writableEnded) sendJson(res, s, b)
    }
  }
}

function stripStatus (result) {
  if (!result || typeof result !== 'object') return { data: result ?? null }
  const { __status, ...rest } = result
  return rest
}

/** Marker so an endpoint can choose a status without touching `res`. */
export const withStatus = (status, payload) => ({ __status: status, ...payload })
