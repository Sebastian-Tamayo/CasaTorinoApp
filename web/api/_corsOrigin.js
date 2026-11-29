/**
 * CORS allowlist para APIs con cookie / mutación.
 * Lecturas públicas (carta) pueden seguir con *.
 */
const DEFAULT_ALLOWED = [
  'https://casa-torino-web.vercel.app',
  'https://reservas-casatorino.vercel.app',
  'https://casa-torino-app.vercel.app',
]

function allowedOrigins() {
  const extra = String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return [...new Set([...DEFAULT_ALLOWED, ...extra])]
}

function isPreviewOrigin(origin) {
  try {
    const u = new URL(origin)
    if (u.protocol !== 'https:') return false
    const h = u.hostname
    return (
      h.endsWith('.vercel.app') &&
      (h.includes('casa-torino-web') ||
        h.includes('reservas-casatorino') ||
        h.includes('casa-torino-app'))
    )
  } catch {
    return false
  }
}

/** Origen permitido o '' si no hay match (no reflejar orígenes arbitrarios). */
function resolveCorsOrigin(req) {
  const origin = String(req?.headers?.origin || '').trim()
  if (!origin) return ''
  if (allowedOrigins().includes(origin)) return origin
  if (isPreviewOrigin(origin)) return origin
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return origin
  }
  return ''
}

function applyRestrictedCors(req, res, methods = 'GET,POST,OPTIONS') {
  const origin = resolveCorsOrigin(req)
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Credentials', 'true')
  }
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Tpv-Key, X-Tpv-Client-Version, Cache-Control',
  )
}

module.exports = {
  allowedOrigins,
  resolveCorsOrigin,
  applyRestrictedCors,
}
