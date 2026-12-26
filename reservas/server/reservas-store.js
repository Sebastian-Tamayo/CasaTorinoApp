/**
 * Persistencia de reservas — Supabase ops_kv (plan gratis).
 * Sustituye Vercel Edge Config (cuota writes agotada).
 *
 * Env (proyecto Vercel reservas-casatorino):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY  (o SUPABASE_SECRET_KEY / SUPABASE_ANON_KEY)
 *
 * Claves ops_kv: `reservas` · `encargos` · `tpvReservaAlerts`
 * Encargos es paralelo a reservas (no migra ni mezcla datos existentes).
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
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '',
)

const ITEM_KEY = 'reservas'
const ENCARGOS_KEY = 'encargos'
const ALERTS_KEY = 'tpvReservaAlerts'
const ALERTS_MAX = 30
const ALERT_TTL_MS = 24 * 60 * 60 * 1000

/** @type {null | { items: any[], kvUpdatedAt: number, localAt: number }} */
let memory = null
/** @type {null | { items: any[], kvUpdatedAt: number, localAt: number }} */
let encargosMemory = null
/** TTL memoria instancia warm — menos lecturas ops_kv en poll staff. */
const MEMORY_TTL_MS = 4000

export function cors(res, methods = 'GET,POST,PUT,OPTIONS') {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Cache-Control')
  res.setHeader('Cache-Control', 'no-store')
}

export function mapItem(raw) {
  if (!raw) return raw
  const { _id, ...rest } = raw
  return { ...rest, id: rest.id || _id }
}

function assertConfig() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error(
      'Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (o ANON) en Vercel (reservas)',
    )
  }
}

/**
 * Rol efectivo de la key (sin exponer secreto). Antes de SQL 012 → service_role.
 * @returns {'service_role'|'anon'|'authenticated'|'unknown'|'none'}
 */
export function getSupabaseKeyRole() {
  if (!SUPABASE_KEY) return 'none'
  const k = SUPABASE_KEY
  if (k.startsWith('sb_secret_') || k.startsWith('sb_service_')) {
    return 'service_role'
  }
  if (k.startsWith('sb_publishable_')) return 'anon'
  const parts = k.split('.')
  if (parts.length >= 2) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
      const json = Buffer.from(b64 + pad, 'base64').toString('utf8')
      const payload = JSON.parse(json)
      const role = String(payload.role || '').trim()
      if (
        role === 'service_role' ||
        role === 'anon' ||
        role === 'authenticated'
      ) {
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function sbFetch(path, options = {}) {
  assertConfig()
  const url = `${SUPABASE_URL}/rest/v1/${path.replace(/^\//, '')}`
  let lastErr = null
  for (let attempt = 1; attempt <= 4; attempt++) {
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
      if (
        err &&
        err.status &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 429
      ) {
        throw err
      }
      await sleep(80 * attempt * attempt)
    }
  }
  throw lastErr || new Error('supabase fetch failed')
}

async function readOpsKeyRow(key) {
  const rows = await sbFetch(
    `ops_kv?key=eq.${encodeURIComponent(key)}&select=key,value,updated_at`,
    { method: 'GET' },
  )
  if (!Array.isArray(rows) || !rows.length) return null
  return rows[0]
}

async function readOpsKey(key) {
  const row = await readOpsKeyRow(key)
  return row ? row.value : null
}

function itemsFromKvValue(value) {
  if (Array.isArray(value)) return value
  if (value && Array.isArray(value.items)) return value.items
  return []
}

async function writeOpsKey(key, value) {
  const payload = {
    key: String(key),
    value,
    updated_at: new Date().toISOString(),
  }
  let lastErr = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await sbFetch('ops_kv?on_conflict=key', {
        method: 'POST',
        headers: {
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify(payload),
      })
      return
    } catch (err) {
      lastErr = err
      const status = err && err.status
      if (status !== 409 && status !== 429 && !(status >= 500)) break
      await sleep(120 * attempt)
    }
  }
  throw lastErr || new Error('ops_kv write failed')
}

async function readItems() {
  const row = await readOpsKeyRow(ITEM_KEY)
  return itemsFromKvValue(row?.value)
}

/** PATCH si ya existe fila; POST upsert si es la primera escritura. */
async function writeKvItems(key, items, expectedUpdatedAt) {
  const value = { items, updatedAt: Date.now() }
  const nowIso = new Date().toISOString()
  if (expectedUpdatedAt) {
    const patched = await sbFetch(
      `ops_kv?key=eq.${encodeURIComponent(key)}&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ value, updated_at: nowIso }),
      },
    )
    if (!Array.isArray(patched) || !patched.length) return null
    return patched[0]
  }
  await writeOpsKey(key, value)
  return (await readOpsKeyRow(key)) || { value, updated_at: nowIso }
}

function normalizeAlerts(value) {
  const raw = Array.isArray(value?.alerts)
    ? value.alerts
    : Array.isArray(value)
      ? value
      : []
  const now = Date.now()
  const alerts = raw
    .filter((a) => a && a.id)
    .filter((a) => {
      const created = Date.parse(String(a.createdAt || '')) || 0
      return !created || now - created < ALERT_TTL_MS
    })
    .slice(0, ALERTS_MAX)
  return {
    alerts,
    updatedAt: Number(value?.updatedAt) || now,
  }
}

async function loadItems() {
  const row = await readOpsKeyRow(ITEM_KEY)
  const remoteUpdated = row ? Date.parse(row.updated_at) || 0 : 0
  if (
    memory &&
    Array.isArray(memory.items) &&
    memory.kvUpdatedAt === remoteUpdated &&
    remoteUpdated > 0 &&
    Date.now() - Number(memory.localAt || 0) < MEMORY_TTL_MS
  ) {
    return memory.items
  }
  const items = itemsFromKvValue(row?.value)
  memory = { items, kvUpdatedAt: remoteUpdated, localAt: Date.now() }
  return items
}

async function saveItems(items, expectedUpdatedAt) {
  const written = await writeKvItems(ITEM_KEY, items, expectedUpdatedAt)
  if (!written) return null
  const remoteUpdated = Date.parse(written.updated_at) || Date.now()
  memory = { items, kvUpdatedAt: remoteUpdated, localAt: Date.now() }
  return items
}

export async function listReservas() {
  const items = await loadItems()
  return items.map(mapItem)
}

export async function createReserva(item) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const row = await readOpsKeyRow(ITEM_KEY)
    const expectedAt = row?.updated_at || null
    const items = itemsFromKvValue(row?.value)
    const next = [item, ...items]
    const saved = await saveItems(next, expectedAt)
    if (saved) return mapItem(item)
    memory = null
    await sleep(45 * attempt)
  }
  throw new Error(
    'No se pudo guardar la reserva (sincronización). Reinténtalo en unos segundos.',
  )
}

export async function updateReserva(id, patch) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const row = await readOpsKeyRow(ITEM_KEY)
    const expectedAt = row?.updated_at || null
    const items = itemsFromKvValue(row?.value)
    const idx = items.findIndex((r) => r.id === id || r._id === id)
    if (idx < 0) return null
    const current = items[idx]
    const clean = Object.fromEntries(
      Object.entries(patch || {}).filter(([, v]) => v !== undefined),
    )
    const nextItem = {
      ...current,
      ...clean,
      id: current.id || id,
      codigo: current.codigo,
      createdAt: current.createdAt,
      creadoPor: current.creadoPor,
      updatedAt: new Date().toISOString(),
    }
    const next = items.slice()
    next[idx] = nextItem
    const saved = await saveItems(next, expectedAt)
    if (saved) return mapItem(nextItem)
    memory = null
    await sleep(45 * attempt)
  }
  throw new Error('No se pudo actualizar la reserva (sincronización).')
}

/* ─── Encargos (store paralelo; no toca `reservas`) ─── */

async function readEncargoItems() {
  const row = await readOpsKeyRow(ENCARGOS_KEY)
  return itemsFromKvValue(row?.value)
}

async function loadEncargoItems() {
  const row = await readOpsKeyRow(ENCARGOS_KEY)
  const remoteUpdated = row ? Date.parse(row.updated_at) || 0 : 0
  if (
    encargosMemory &&
    Array.isArray(encargosMemory.items) &&
    encargosMemory.kvUpdatedAt === remoteUpdated &&
    remoteUpdated > 0 &&
    Date.now() - Number(encargosMemory.localAt || 0) < MEMORY_TTL_MS
  ) {
    return encargosMemory.items
  }
  const items = itemsFromKvValue(row?.value)
  encargosMemory = { items, kvUpdatedAt: remoteUpdated, localAt: Date.now() }
  return items
}

async function saveEncargoItems(items, expectedUpdatedAt) {
  const written = await writeKvItems(ENCARGOS_KEY, items, expectedUpdatedAt)
  if (!written) return null
  const remoteUpdated = Date.parse(written.updated_at) || Date.now()
  encargosMemory = { items, kvUpdatedAt: remoteUpdated, localAt: Date.now() }
  return items
}

export async function listEncargos() {
  const items = await loadEncargoItems()
  return items.map(mapItem)
}

export async function createEncargo(item) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const row = await readOpsKeyRow(ENCARGOS_KEY)
    const expectedAt = row?.updated_at || null
    const items = itemsFromKvValue(row?.value)
    const next = [item, ...items]
    const saved = await saveEncargoItems(next, expectedAt)
    if (saved) return mapItem(item)
    encargosMemory = null
    await sleep(45 * attempt)
  }
  throw new Error(
    'No se pudo guardar el encargo (sincronización). Reinténtalo en unos segundos.',
  )
}

export async function updateEncargo(id, patch) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const row = await readOpsKeyRow(ENCARGOS_KEY)
    const expectedAt = row?.updated_at || null
    const items = itemsFromKvValue(row?.value)
    const idx = items.findIndex((r) => r.id === id || r._id === id)
    if (idx < 0) return null
    const current = items[idx]
    const clean = Object.fromEntries(
      Object.entries(patch || {}).filter(([, v]) => v !== undefined),
    )
    const nextItem = {
      ...current,
      ...clean,
      id: current.id || id,
      codigo: current.codigo,
      kind: 'encargo',
      createdAt: current.createdAt,
      creadoPor: current.creadoPor,
      updatedAt: new Date().toISOString(),
    }
    const next = items.slice()
    next[idx] = nextItem
    const saved = await saveEncargoItems(next, expectedAt)
    if (saved) return mapItem(nextItem)
    encargosMemory = null
    await sleep(45 * attempt)
  }
  throw new Error('No se pudo actualizar el encargo (sincronización).')
}

async function loadAlerts() {
  const value = await readOpsKey(ALERTS_KEY)
  return normalizeAlerts(value)
}

async function saveAlerts(alerts) {
  const payload = {
    alerts: alerts.slice(0, ALERTS_MAX),
    updatedAt: Date.now(),
  }
  await writeOpsKey(ALERTS_KEY, payload)
  return payload
}

/** Avisos TPV: reserva hecha desde la web */
export async function listTpvReservaAlerts() {
  const { alerts, updatedAt } = await loadAlerts()
  return { alerts, updatedAt }
}

export async function pushTpvReservaAlert(alert) {
  if (!alert || !alert.id) throw new Error('alert.id requerido')
  const { alerts } = await loadAlerts()
  const next = [alert, ...alerts.filter((a) => a && a.id !== alert.id)].slice(
    0,
    ALERTS_MAX,
  )
  const saved = await saveAlerts(next)
  return { alert, ...saved }
}

export async function ackTpvReservaAlert(id) {
  const alertId = String(id || '').trim()
  const { alerts } = await loadAlerts()
  if (!alertId) {
    const saved = await saveAlerts([])
    return { ok: true, removed: alerts.length, ...saved }
  }
  const next = alerts.filter((a) => a && a.id !== alertId)
  const saved = await saveAlerts(next)
  return { ok: true, removed: alerts.length - next.length, ...saved }
}

/** Compat: algunos scripts antiguos importaban STORE */
export const STORE = ''

export function getStoreBackend() {
  return SUPABASE_URL && SUPABASE_KEY ? 'supabase-ops_kv' : 'none'
}
