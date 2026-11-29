/**
 * Rate-limit en memoria por instancia warm (Vercel).
 * No es global multi-región; reduce fuerza bruta de PIN en la misma lambda.
 */
const buckets = new Map()

function clientKey(req, suffix = '') {
  const xf = String(req?.headers?.['x-forwarded-for'] || '')
    .split(',')[0]
    .trim()
  const ip =
    xf ||
    String(req?.headers?.['x-real-ip'] || '').trim() ||
    String(req?.socket?.remoteAddress || 'unknown')
  return `${ip}|${suffix}`
}

/**
 * @returns {{ ok: true } | { ok: false, retryAfterSec: number }}
 */
function checkPinRateLimit(req, opts = {}) {
  const max = Number(opts.max) > 0 ? Number(opts.max) : 25
  const windowMs = Number(opts.windowMs) > 0 ? Number(opts.windowMs) : 15 * 60 * 1000
  const key = clientKey(req, opts.suffix || 'pin')
  const now = Date.now()
  let b = buckets.get(key)
  if (!b || now >= b.resetAt) {
    b = { count: 0, resetAt: now + windowMs }
    buckets.set(key, b)
  }
  b.count += 1
  if (b.count > max) {
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)),
    }
  }
  return { ok: true }
}

/** Limpieza oportunista (pocas claves). */
function prunePinRateLimits() {
  const now = Date.now()
  for (const [k, b] of buckets) {
    if (!b || now >= b.resetAt) buckets.delete(k)
  }
}

module.exports = { checkPinRateLimit, clientKey, prunePinRateLimits }
