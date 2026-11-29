/**
 * Unit tests — rate-limit PIN + CORS allowlist (sin red).
 */
const assert = require('assert')
const {
  checkPinRateLimit,
  prunePinRateLimits,
} = require('../api/_pinRateLimit')
const {
  resolveCorsOrigin,
  applyRestrictedCors,
} = require('../api/_corsOrigin')

function fakeReq(ip, origin) {
  return {
    headers: {
      'x-forwarded-for': ip,
      origin: origin || '',
    },
  }
}

function fakeRes() {
  const headers = {}
  return {
    headers,
    setHeader(k, v) {
      headers[k] = v
    },
  }
}

prunePinRateLimits()
const reqA = fakeReq('203.0.113.10')
let okCount = 0
for (let i = 0; i < 80; i++) {
  const r = checkPinRateLimit(reqA, {
    max: 80,
    windowMs: 60_000,
    suffix: 'test-a',
  })
  if (r.ok) okCount++
}
assert.strictEqual(okCount, 80, '80 intentos permitidos')
const blocked = checkPinRateLimit(reqA, {
  max: 80,
  windowMs: 60_000,
  suffix: 'test-a',
})
assert.strictEqual(blocked.ok, false, 'el 81º bloquea')
assert.ok(blocked.retryAfterSec >= 1)

const reqB = fakeReq('203.0.113.11')
assert.strictEqual(
  checkPinRateLimit(reqB, { max: 80, windowMs: 60_000, suffix: 'test-b' }).ok,
  true,
  'otra IP no comparte bucket',
)

assert.strictEqual(
  resolveCorsOrigin(fakeReq('1.1.1.1', 'https://casa-torino-web.vercel.app')),
  'https://casa-torino-web.vercel.app',
)
assert.strictEqual(
  resolveCorsOrigin(fakeReq('1.1.1.1', 'https://evil.example')),
  '',
  'origen arbitrario rechazado',
)
assert.strictEqual(
  resolveCorsOrigin(fakeReq('1.1.1.1', 'http://localhost:5173')),
  'http://localhost:5173',
)

const res = fakeRes()
applyRestrictedCors(
  fakeReq('1.1.1.1', 'https://evil.example'),
  res,
  'GET,POST',
)
assert.ok(
  !res.headers['Access-Control-Allow-Origin'],
  'no refleja origen no allowlist',
)

const resOk = fakeRes()
applyRestrictedCors(
  fakeReq('1.1.1.1', 'https://casa-torino-web.vercel.app'),
  resOk,
  'GET,POST',
)
assert.strictEqual(
  resOk.headers['Access-Control-Allow-Origin'],
  'https://casa-torino-web.vercel.app',
)

// Fallbacks PIN no tumbaron prod
process.env.TPV_PIN = process.env.TPV_PIN || '9999'
delete require.cache[require.resolve('../api/_tpvUsers')]
const users = require('../api/_tpvUsers')
assert.strictEqual(users.HUB_ACCESS_PIN, '0912')
assert.strictEqual(users.CREATE_USER_PIN, '2908')
assert.ok(!require('../api/_tpvAudit').ADMIN_PIN)

console.log('OK test-security-hardening')
