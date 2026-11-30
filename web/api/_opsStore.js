/**
 * Casa Torino — almacén operativo 24/7
 * Backend: Supabase (tabla public.ops_kv) — plan gratis
 *
 * Claves: kitchen | tpv | jornada | cierres | carta | informe-log | informe-html:*
 *
 * Env (Vercel proyecto casa-torino-web):
 *   SUPABASE_URL
 *   SUPABASE_ANON_KEY   (o SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY)
 *   RESEND_API_KEY / REPORT_EMAIL_TO / REPORT_EMAIL_FROM (informes email)
 */
function cleanToken(raw) {
  let t = String(raw || '').trim()
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    t = t.slice(1, -1)
  }
  return t.trim()
}

const SUPABASE_URL = cleanToken(
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '',
).replace(/\/$/, '')
const SUPABASE_KEY = cleanToken(
  process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '',
)

/** Cache en memoria por instancia warm (reduce roundtrips Supabase / CPU). */
const MEM_TTL_MS = 2500

/** @type {Record<string, { value: any, at: number }>} */
const memory = Object.create(null)

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function assertConfig() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error(
      'Falta SUPABASE_URL / SUPABASE_ANON_KEY (o SECRET) en Vercel',
    )
  }
}

/**
 * Rol efectivo de la key de servidor (sin exponer el secreto).
 * Necesario antes de aplicar SQL 012: debe ser `service_role`.
 * @returns {'service_role'|'anon'|'authenticated'|'unknown'|'none'}
 */
function getSupabaseKeyRole() {
  if (!SUPABASE_KEY) return 'none'
  const k = SUPABASE_KEY
  if (k.startsWith('sb_secret_') || k.startsWith('sb_service_')) {
    return 'service_role'
  }
  if (k.startsWith('sb_publishable_')) return 'anon'
  // JWT legacy: payload.role
  const parts = k.split('.')
  if (parts.length >= 2) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
      const json = Buffer.from(b64 + pad, 'base64').toString('utf8')
      const payload = JSON.parse(json)
      const role = String(payload.role || '').trim()
      if (role === 'service_role' || role === 'anon' || role === 'authenticated') {
        return role
      }
    } catch {
      /* ignore */
    }
  }
  return 'unknown'
}

function restHeaders(extra = {}) {
  return {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Prefer: 'return=representation',
    ...extra,
  }
}

async function sbFetch(path, options = {}) {
  assertConfig()
  const url = `${SUPABASE_URL}/rest/v1/${path.replace(/^\//, '')}`
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, {
        ...options,
        headers: restHeaders(options.headers || {}),
        cache: 'no-store',
      })
      const text = await r.text()
      let data = null
      if (text && text.trim()) {
        try {
          data = JSON.parse(text)
        } catch {
          data = text
        }
      }
      if (!r.ok) {
        const msg =
          (data && data.message) ||
          (data && data.error) ||
          (typeof data === 'string' ? data : '') ||
          `supabase ${r.status}`
        const err = new Error(msg)
        err.status = r.status
        err.body = data
        throw err
      }
      return data
    } catch (err) {
      lastErr = err
      if (err && err.status && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err
      }
      await sleep(60 * attempt * attempt)
    }
  }
  throw lastErr || new Error('supabase fetch failed')
}

async function readRow(key) {
  const rows = await sbFetch(
    `ops_kv?key=eq.${encodeURIComponent(key)}&select=key,value,updated_at`,
    { method: 'GET', headers: { Prefer: 'return=representation' } },
  )
  if (!Array.isArray(rows) || !rows.length) return null
  return rows[0]
}

async function writeRow(key, value) {
  const payload = {
    key: String(key),
    value,
    updated_at: new Date().toISOString(),
  }
  // Upsert por PK
  const rows = await sbFetch('ops_kv?on_conflict=key', {
    method: 'POST',
    headers: {
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify(payload),
  })
  memory[key] = { value, at: Date.now() }
  return Array.isArray(rows) ? rows[0] : payload
}

/**
 * Compare-and-swap: PATCH solo si updated_at de fila coincide.
 * @returns {object|null} fila escrita, o null si conflicto
 */
async function writeRowIfMatch(key, value, expectedUpdatedAt) {
  if (!expectedUpdatedAt) {
    return writeRow(key, value)
  }
  const payload = {
    value,
    updated_at: new Date().toISOString(),
  }
  const rows = await sbFetch(
    `ops_kv?key=eq.${encodeURIComponent(key)}&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(payload),
    },
  )
  if (!Array.isArray(rows) || !rows.length) return null
  memory[key] = { value, at: Date.now() }
  return rows[0]
}

/**
 * @param {string} key
 * @param {any|Function} fallback
 * @param {{ fresh?: boolean }} [opts]
 */
async function getJson(key, fallback, opts = {}) {
  const fresh = Boolean(opts.fresh)
  if (!fresh) {
    const cached = memory[key]
    if (cached && cached.value != null && Date.now() - cached.at < MEM_TTL_MS) {
      return cached.value
    }
  }

  let value = null
  try {
    const row = await readRow(key)
    if (row && row.value != null) value = row.value
  } catch (err) {
    console.warn('[opsStore] get', key, err)
    throw err
  }

  if (value == null) {
    value = typeof fallback === 'function' ? fallback() : fallback
  }
  memory[key] = { value, at: Date.now() }
  return value
}

async function setJson(key, value) {
  await writeRow(key, value)
  return value
}

/**
 * Read-modify-write con CAS en ops_kv.updated_at (PostgREST PATCH filtrado).
 * No re-ejecuta el mutator tras un put exitoso (evita duplicar comandas).
 */
async function updateJson(key, fallback, mutator) {
  let lastErr = null
  for (let attempt = 1; attempt <= 6; attempt++) {
    let row = null
    try {
      row = await readRow(key)
    } catch (err) {
      lastErr = err
      await sleep(40 * attempt * attempt)
      continue
    }

    let current = row && row.value != null ? row.value : null
    if (current == null) {
      current = typeof fallback === 'function' ? fallback() : fallback
    }
    const base =
      current && typeof current === 'object'
        ? JSON.parse(JSON.stringify(current))
        : typeof fallback === 'function'
          ? fallback()
          : fallback
    const next = await mutator(base)
    if (!next || typeof next !== 'object') {
      throw new Error('updateJson mutator must return object')
    }
    // Misma referencia que base = sin cambios (purga diaria, scrub) → 0 escritura SB
    if (next === base) {
      const keep = current != null ? current : next
      memory[key] = { value: keep, at: Date.now() }
      return keep
    }
    next.updatedAt = Date.now()

    try {
      if (!row) {
        // Primera escritura: upsert; carrera rara en create
        await writeRow(key, next)
        memory[key] = { value: next, at: Date.now() }
        return next
      }
      const written = await writeRowIfMatch(key, next, row.updated_at)
      if (!written) {
        lastErr = new Error('updateJson conflict')
        await sleep(35 * attempt * attempt)
        continue
      }
      return next
    } catch (err) {
      lastErr = err
      if (err && err.status && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err
      }
      await sleep(40 * attempt * attempt)
    }
  }
  throw lastErr || new Error('updateJson conflict')
}

module.exports = {
  getJson,
  setJson,
  updateJson,
  hasBlob: () => false,
  getBackend: () => (SUPABASE_URL && SUPABASE_KEY ? 'supabase' : 'none'),
  hasSupabase: () => Boolean(SUPABASE_URL && SUPABASE_KEY),
  getSupabaseKeyRole,
  SUPABASE_URL,
  SUPABASE_KEY,
}
