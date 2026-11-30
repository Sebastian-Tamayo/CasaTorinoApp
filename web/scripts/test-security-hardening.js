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

// getSupabaseKeyRole: JWT payload + prefijos sb_*
{
  const path = require('path')
  const Module = require('module')
  const storePath = path.join(__dirname, '../api/_opsStore.js')
  function withKey(key, fn) {
    const prev = {
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    }
    process.env.SUPABASE_URL = 'https://example.supabase.co'
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    delete process.env.SUPABASE_SECRET_KEY
    delete process.env.SUPABASE_ANON_KEY
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    process.env.SUPABASE_SERVICE_ROLE_KEY = key
    delete require.cache[require.resolve(storePath)]
    try {
      fn(require(storePath))
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
      delete require.cache[require.resolve(storePath)]
    }
  }
  const enc = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url')
  withKey(`hdr.${enc({ role: 'service_role' })}.sig`, (m) => {
    assert.strictEqual(m.getSupabaseKeyRole(), 'service_role')
  })
  withKey(`hdr.${enc({ role: 'anon' })}.sig`, (m) => {
    assert.strictEqual(m.getSupabaseKeyRole(), 'anon')
  })
  withKey('sb_secret_test', (m) => {
    assert.strictEqual(m.getSupabaseKeyRole(), 'service_role')
  })
  withKey('sb_publishable_test', (m) => {
    assert.strictEqual(m.getSupabaseKeyRole(), 'anon')
  })
}

console.log('OK test-security-hardening')
