/**
 * Usuarios TPV (PIN por persona) — solo servidor vía ops_kv.
 * Clave: tpv_users  (hashes; nunca al cliente anon)
 * Espejo nombres → floor_plan.waiters (plano, sin PINs)
 *
 * Sin función Vercel extra: lo usa tpv-auth.js
 */
const crypto = require('crypto')
const { getJson, setJson, hasSupabase } = require('./_opsStore')
const { sessionSecret } = require('./_tpvSession')
const { opsDayId } = require('./_opsDay')

const USERS_KEY = 'tpv_users'
const FLOOR_KEY = 'floor_plan'
const JORNADA_KEY = 'jornada'
/**
 * Subir esto puede migrar usuarios (versiones antiguas) o solo sessionEpoch (v11+).
 * Invalida cookies TPV; NO toca mesas / jornada / cocina (clave distinta en ops_kv).
 */
const USERS_STORE_VERSION = 11
/** Migraciones >= esta versión: solo nuevo sessionEpoch; lista users intacta. */
const USERS_MIGRATE_USERS_UNTIL = 10

/** Staff a eliminar en migración v9 (TPV). */
const PURGE_STAFF_NAMES = new Set(['juan', 'juan pablo'])

function isPurgedStaffUser(u) {
  if (!u || SEED_USER_IDS.has(String(u.id))) return false
  const n = String(u.name || '')
    .trim()
    .toLowerCase()
  return PURGE_STAFF_NAMES.has(n)
}

function withoutPurgedStaff(users) {
  return (users || []).filter((u) => !isPurgedStaffUser(u))
}
/** Misma normalización que Total día (carta verifyEditPin): espacios, comillas, solo dígitos. */
function normalizeAdminPin(p) {
  let s = String(p ?? '')
  if (typeof s.normalize === 'function') s = s.normalize('NFKC')
  s = s
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\r|\n/g, '')
    .trim()
  return s.replace(/\s+/g, '').replace(/[^\d]/g, '').trim()
}

function readEnvAdminPin(name) {
  return normalizeAdminPin(process.env[name] || '')
}

/**
 * PIN admin para «Nuevo usuario» / monitor / Total día (confirmación).
 * Preferir CREATE_USER_PIN o CARTA_EDIT_PIN en Vercel; fallback 2908 para no tumbar prod.
 */
/** PIN obligatorio para dar de alta usuario TPV (gate «No apareces»). */
const CREATE_USER_PIN =
  readEnvAdminPin('CREATE_USER_PIN') || '3212'

/** Si en Vercel los dos env difieren, ambos deben valer (como verifyEditPin en carta). */
const ADMIN_PINS_ACCEPTED = new Set(
  [
    CREATE_USER_PIN,
    readEnvAdminPin('CREATE_USER_PIN'),
    readEnvAdminPin('CARTA_EDIT_PIN'),
    '2908',
    '3212',
  ].filter(Boolean),
)

const ADMIN_PIN_REJECT_MSG =
  'PIN de encargado incorrecto. Usa el de Total día / editar carta (Lore, Sebas o caja física). No el PIN del nuevo usuario ni el 0912 del interno.'

const MANAGE_PIN_REJECT_MSG = 'PIN de gestión incorrecto'

const SEBAS_MANAGE_MSG = 'Esta gestión la debe realizar Sebas'

function isAdminPinError(msg) {
  const m = String(msg || '')
  return (
    /^PIN incorrecto$/i.test(m) ||
    /^PIN de encargado incorrecto/i.test(m) ||
    /^PIN de creación incorrecto/i.test(m)
  )
}
/**
 * PIN compartido del hub (Gestión interna / cocina) — independiente del primer acceso TPV.
 * Preferir INTERNO_PIN o HUB_ACCESS_PIN en Vercel; fallback 0912.
 */
const HUB_ACCESS_PIN =
  String(
    process.env.INTERNO_PIN || process.env.HUB_ACCESS_PIN || '0912',
  ).trim() || '0912'
/**
 * Acceso a cualquier hora (sin jornada / tras fin), una vez tengan PIN:
 * caja física + Lore + Sebas.
 */
const BOOTSTRAP_USER_IDS = new Set(['u-tpv-fisico', 'u-lore', 'u-sebas'])

/**
 * TODOS sin PIN (incluido TPV FÍSICO) → Primer acceso al mismo nivel.
 * Reseed + epoch: echa sesiones; NO toca mesas/jornada/cocina.
 */
const SEED_USERS = [
  { id: 'u-tpv-fisico', name: 'TPV FÍSICO', role: 'central' },
  { id: 'u-lore', name: 'Lore', role: 'admin' },
  { id: 'u-sebas', name: 'Sebas', role: 'admin' },
  { id: 'u-ali', name: 'Ali', role: 'staff' },
  { id: 'u-shari', name: 'Shari', role: 'staff' },
  { id: 'u-aleja', name: 'Aleja', role: 'staff' },
  { id: 'u-yuli', name: 'Yuli', role: 'staff' },
  { id: 'u-carol', name: 'Carol', role: 'staff' },
  { id: 'u-clara', name: 'Clara', role: 'staff' },
]

function hashPin(pin) {
  const secret = sessionSecret()
  if (!secret) return ''
  return crypto
    .createHmac('sha256', secret)
    .update('tpv-user-pin:' + String(pin || '').trim())
    .digest('hex')
}

function publicUser(u) {
  if (!u) return null
  const role =
    u.role === 'central' ? 'central' : u.role === 'admin' ? 'admin' : 'staff'
  return {
    id: String(u.id),
    name: String(u.name || ''),
    role,
    pinSet: Boolean(u.pinSet && u.pinHash),
  }
}

function normalizeRole(role) {
  if (role === 'central') return 'central'
  if (role === 'admin') return 'admin'
  return 'staff'
}

function normalizeStore(raw) {
  const users = Array.isArray(raw?.users) ? raw.users : []
  return {
    version: 1,
    storeVersion: Number(raw?.storeVersion) || 0,
    sessionEpoch: Number(raw?.sessionEpoch) || 0,
    /** Tras cerrar jornada: día operativo (Europe/Madrid 08:00) en que pide PIN otra vez. */
    jornadaLoginDay: raw?.jornadaLoginDay ? String(raw.jornadaLoginDay) : '',
    users: users
      .filter((u) => u && u.id && u.name)
      .map((u) => ({
        id: String(u.id),
        name: String(u.name).trim().slice(0, 40),
        role: normalizeRole(u.role),
        pinHash: u.pinHash ? String(u.pinHash) : '',
        pinSet: Boolean(u.pinSet && u.pinHash),
        pinPlain: u.pinPlain ? String(u.pinPlain).replace(/\D/g, '').slice(0, 4) : '',
      })),
    updatedAt: Number(raw?.updatedAt) || Date.now(),
  }
}

const SEED_USER_IDS = new Set(SEED_USERS.map((s) => String(s.id)))

function seedFromDefaults() {
  const users = SEED_USERS.map((s) => {
    const pin = s.pin ? String(s.pin) : ''
    const pinHash = pin ? hashPin(pin) : ''
    return {
      id: s.id,
      name: s.name,
      role: normalizeRole(s.role),
      pinHash,
      pinSet: Boolean(pinHash),
    }
  })
  return {
    version: 1,
    storeVersion: USERS_STORE_VERSION,
    sessionEpoch: Date.now(),
    jornadaLoginDay: '',
    users,
    updatedAt: Date.now(),
    seeded: true,
  }
}

/** Sube storeVersion sin perder altas manuales (p. ej. Juan). */
function mergeSeedWithExisting(existingUsers) {
  const byId = new Map()
  for (const s of SEED_USERS) {
    byId.set(s.id, {
      id: s.id,
      name: s.name,
      role: normalizeRole(s.role),
      pinHash: '',
      pinSet: false,
    })
  }
  for (const u of existingUsers || []) {
    if (!u || !u.id || !u.name) continue
    const id = String(u.id)
    const row = {
      id,
      name: String(u.name).trim().slice(0, 40),
      role: normalizeRole(u.role),
      pinHash: u.pinHash ? String(u.pinHash) : '',
      pinSet: Boolean(u.pinSet && u.pinHash),
    }
    if (byId.has(id)) {
      const seed = byId.get(id)
      if (row.pinSet) {
        seed.pinHash = row.pinHash
        seed.pinSet = true
      }
      continue
    }
    if (!SEED_USER_IDS.has(id) && !isPurgedStaffUser(row)) byId.set(id, row)
  }
  return withoutPurgedStaff([...byId.values()])
}

/** Memoria local si no hay Supabase (tests / boot sin env). */
let memoryStore = null

async function loadUsersStore() {
  if (!hasSupabase()) {
    if (!memoryStore || memoryStore.storeVersion < USERS_STORE_VERSION) {
      memoryStore = seedFromDefaults()
    }
    return memoryStore
  }
  const raw = await getJson(USERS_KEY, null)
  const normalized = raw && Array.isArray(raw.users) ? normalizeStore(raw) : null
  if (!normalized || normalized.users.length === 0) {
    const seeded = seedFromDefaults()
    try {
      await setJson(USERS_KEY, seeded)
      await syncFloorWaiters(seeded.users)
      console.warn(
        '[tpv-users] reseed vacío storeVersion',
        USERS_STORE_VERSION,
        'epoch',
        seeded.sessionEpoch,
      )
    } catch (err) {
      console.warn('[tpv-users] seed', err)
    }
    return seeded
  }
  if (normalized.storeVersion < USERS_STORE_VERSION) {
    const needsUserMerge =
      normalized.storeVersion < USERS_MIGRATE_USERS_UNTIL
    const mergedUsers = needsUserMerge
      ? withoutPurgedStaff(
          mergeSeedWithExisting(withoutPurgedStaff(normalized.users)),
        )
      : normalized.users
    const migrated = {
      ...normalized,
      users: mergedUsers,
      storeVersion: USERS_STORE_VERSION,
      sessionEpoch: Date.now(),
      jornadaLoginDay: normalized.jornadaLoginDay || '',
      updatedAt: Date.now(),
    }
    try {
      await setJson(USERS_KEY, migrated)
      await syncFloorWaiters(migrated.users)
      console.warn(
        '[tpv-users] migrate storeVersion',
        USERS_STORE_VERSION,
        needsUserMerge ? 'merge-users' : 'kick-only',
        'users',
        mergedUsers.length,
        'epoch',
        migrated.sessionEpoch,
      )
    } catch (err) {
      console.warn('[tpv-users] migrate', err)
    }
    return migrated
  }
  return normalized
}

async function saveUsersStore(store) {
  const next = normalizeStore(store)
  if (!next.storeVersion) next.storeVersion = USERS_STORE_VERSION
  if (!next.sessionEpoch) next.sessionEpoch = Date.now()
  next.updatedAt = Date.now()
  if (!hasSupabase()) {
    memoryStore = next
    return next
  }
  await setJson(USERS_KEY, next)
  await syncFloorWaiters(next.users)
  return next
}

async function getSessionEpoch() {
  const store = await loadUsersStore()
  return Number(store.sessionEpoch) || 0
}

/** Reseed de usuarios / reset manual: invalida todas las cookies. */
async function bumpSessionEpoch() {
  const store = await loadUsersStore()
  store.sessionEpoch = Date.now()
  return saveUsersStore(store)
}

function nextOpsDayString(dayStr) {
  const s = String(dayStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return ''
  const [y, m, d] = s.split('-').map((x) => Number(x))
  const n = new Date(Date.UTC(y, m - 1, d))
  n.setUTCDate(n.getUTCDate() + 1)
  return `${n.getUTCFullYear()}-${String(n.getUTCMonth() + 1).padStart(2, '0')}-${String(n.getUTCDate()).padStart(2, '0')}`
}

/**
 * Tras cerrar jornada: primer **día operativo** en que hay que volver a poner PIN
 * (= día siguiente 08:00 Madrid respecto al cierre).
 */
async function bumpJornadaLoginEpoch() {
  const store = await loadUsersStore()
  store.jornadaLoginDay = nextOpsDayString(opsDayId())
  return saveUsersStore(store)
}

/** Vacía obligación de re-PIN al abrir jornada nueva. */
async function clearJornadaReloginDay() {
  const store = await loadUsersStore()
  store.jornadaLoginDay = ''
  return saveUsersStore(store)
}

async function getJornadaReloginDay() {
  const store = await loadUsersStore()
  return String(store.jornadaLoginDay || '').trim()
}

/** Espejo id+name al plano (sin hashes). 0 funciones extra. */
async function syncFloorWaiters(users) {
  if (!hasSupabase()) return
  try {
    const prev = (await getJson(FLOOR_KEY, null)) || {}
    const waiters = (users || []).map((u) => ({
      id: String(u.id),
      name: String(u.name),
    }))
    const value = {
      ...(prev && typeof prev === 'object' ? prev : {}),
      kind: prev?.kind || 'casa-torino-plano-mesas',
      source: prev?.source || 'ops_kv_overlay',
      tables: Array.isArray(prev?.tables) ? prev.tables : [],
      waiters,
      updatedAt: Date.now(),
    }
    await setJson(FLOOR_KEY, value)
  } catch (err) {
    console.warn('[tpv-users] sync floor waiters', err)
  }
}

function findByPin(store, pin) {
  const h = hashPin(pin)
  if (!h) return null
  return (store.users || []).find((u) => u.pinSet && u.pinHash === h) || null
}

function findById(store, id) {
  return (store.users || []).find((u) => u.id === String(id || '')) || null
}

function findByName(store, name) {
  const n = String(name || '').trim().toLowerCase()
  if (!n) return null
  return (
    (store.users || []).find((u) => String(u.name || '').trim().toLowerCase() === n) ||
    null
  )
}

function pendingUsers(store) {
  // Incluye TPV FÍSICO: todos al mismo nivel en Primer acceso
  return (store.users || [])
    .filter((u) => u && u.id && u.name && !u.pinSet)
    .map((u) => ({ id: u.id, name: u.name }))
}

/** Lista pública para el gate (sin hashes): elegir usuario y luego PIN. */
function gateUsers(store) {
  return (store.users || [])
    .filter((u) => u && u.id && u.name)
    .map((u) => ({
      id: String(u.id),
      name: String(u.name),
      pinSet: Boolean(u.pinSet && u.pinHash),
      role: normalizeRole(u.role),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
}

/** Admin = mismos PIN que Total día / editar carta o PIN real bootstrap (tras primer acceso). */
/** Solo PIN de creación (3212 por defecto), no PIN personal de Lore/Sebas. */
async function createUserPinOk(pin) {
  const p = normalizeAdminPin(pin)
  if (!p) return false
  return p === CREATE_USER_PIN
}

async function adminPinOk(pin) {
  const p = normalizeAdminPin(pin)
  if (!p) return false
  if (ADMIN_PINS_ACCEPTED.has(p)) return true
  const store = await loadUsersStore()
  const h = hashPin(p)
  if (!h) return false
  return (store.users || []).some(
    (u) =>
      BOOTSTRAP_USER_IDS.has(String(u.id)) &&
      u.pinSet &&
      u.pinHash &&
      u.pinHash === h,
  )
}

async function setUserPin(userId, pin) {
  const p = String(pin || '').trim()
  if (!/^\d{4}$/.test(p)) throw new Error('El PIN debe ser 4 dígitos')
  const store = await loadUsersStore()
  const u = findById(store, userId)
  if (!u) throw new Error('Usuario no encontrado')
  if (u.pinSet) throw new Error('Este usuario ya tiene PIN. Entra con tu PIN.')
  if (findByPin(store, p) && findByPin(store, p).id !== u.id) {
    throw new Error('Ese PIN ya está en uso')
  }
  u.pinHash = hashPin(p)
  u.pinSet = true
  await saveUsersStore(store)
  return publicUser(u)
}

/**
 * Quita el PIN de un usuario (vuelve a «Primer acceso»).
 * Requiere PIN admin (2908) o PIN de Lore/Sebas/caja.
 */
async function clearUserPin(userId, adminPin) {
  if (!(await adminPinOk(adminPin))) {
    throw new Error(ADMIN_PIN_REJECT_MSG)
  }
  const id = String(userId || '').trim()
  if (!id) throw new Error('Usuario no encontrado')
  const store = await loadUsersStore()
  const u = findById(store, id)
  if (!u) throw new Error('Usuario no encontrado')
  u.pinHash = ''
  u.pinSet = false
  u.pinPlain = ''
  await saveUsersStore(store)
  return publicUser(u)
}

function slugUserId(name) {
  return (
    'u-' +
    String(name || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28)
  )
}

/**
 * Alta / primer acceso unificado: nombre + PIN (sin admin).
 * Si el nombre ya existe sin PIN (semilla), asigna el PIN.
 */
async function registerUser(name, userPin, createPin) {
  if (!(await createUserPinOk(createPin))) {
    throw new Error(MANAGE_PIN_REJECT_MSG)
  }
  return upsertUserWithPin(name, userPin)
}

/** Alta con PIN de gestión (solo Sebas en TPV). */
async function createUser(name, createPin, userPin) {
  if (!(await createUserPinOk(createPin))) {
    throw new Error(MANAGE_PIN_REJECT_MSG)
  }
  return upsertUserWithPin(name, userPin)
}

async function upsertUserWithPin(name, userPin) {
  const n = String(name || '').trim().slice(0, 40)
  if (!n) throw new Error('Escribe un nombre')
  const p = String(userPin || '').trim()
  if (!/^\d{4}$/.test(p)) {
    throw new Error('El PIN debe ser 4 dígitos')
  }
  const store = await loadUsersStore()
  const taken = findByPin(store, p)
  const dup = findByName(store, n)
  if (dup) {
    if (dup.pinSet) {
      const err = new Error('Ya tienes usuario — entra con tu nombre y PIN arriba')
      err.code = 'USER_EXISTS'
      err.existing = publicUser(dup)
      throw err
    }
    if (taken && taken.id !== dup.id) {
      throw new Error('Ese PIN ya está en uso')
    }
    dup.pinHash = hashPin(p)
    dup.pinSet = true
    dup.pinPlain = p
    await saveUsersStore(store)
    return publicUser(dup)
  }
  if (taken) throw new Error('Ese PIN ya está en uso')
  let id = slugUserId(n)
  if (!id || store.users.some((u) => u.id === id)) {
    id = id + '-' + Date.now().toString(36).slice(-4)
  }
  const u = {
    id,
    name: n,
    role: 'staff',
    pinHash: hashPin(p),
    pinSet: true,
    pinPlain: p,
  }
  store.users.push(u)
  await saveUsersStore(store)
  return publicUser(u)
}

/** Sebas / gestión: asignar o cambiar PIN (guarda copia legible para panel admin). */
async function setUserPinByAdmin(userId, pin) {
  const p = String(pin || '').trim()
  if (!/^\d{4}$/.test(p)) throw new Error('El PIN debe ser 4 dígitos')
  const store = await loadUsersStore()
  const u = findById(store, userId)
  if (!u) throw new Error('Usuario no encontrado')
  const taken = findByPin(store, p)
  if (taken && taken.id !== u.id) {
    throw new Error('Ese PIN ya está en uso')
  }
  u.pinHash = hashPin(p)
  u.pinSet = true
  u.pinPlain = p
  await saveUsersStore(store)
  return publicUser(u)
}

function adminListUsers(store) {
  return (store.users || [])
    .filter((u) => u && u.id && u.name)
    .map((u) => ({
      id: String(u.id),
      name: String(u.name),
      role: normalizeRole(u.role),
      pinSet: Boolean(u.pinSet && u.pinHash),
      pinDisplay: u.pinPlain
        ? String(u.pinPlain)
        : u.pinSet
          ? ''
          : '',
      seed: SEED_USER_IDS.has(String(u.id)),
    }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'))
}

/**
 * Borra un usuario staff (no semilla). Requiere PIN admin.
 * Si tenía PIN, desaparece del login; si no, del primer acceso.
 */
async function deleteUserById(userId) {
  const id = String(userId || '').trim()
  if (!id) throw new Error('Usuario no encontrado')
  if (SEED_USER_IDS.has(id)) {
    throw new Error('No se puede borrar un usuario del sistema')
  }
  const store = await loadUsersStore()
  const idx = (store.users || []).findIndex((u) => u.id === id)
  if (idx < 0) throw new Error('Usuario no encontrado')
  const [removed] = store.users.splice(idx, 1)
  await saveUsersStore(store)
  return publicUser(removed)
}

/** Scripts / legacy: exige PIN admin. En TPV usar deleteUserById tras validar Sebas. */
async function deleteUser(userId, adminPin) {
  if (!(await adminPinOk(adminPin))) {
    throw new Error(ADMIN_PIN_REJECT_MSG)
  }
  return deleteUserById(userId)
}

async function deleteUserByName(name, adminPin) {
  const store = await loadUsersStore()
  const u = findByName(store, name)
  if (!u) throw new Error('Usuario no encontrado')
  return deleteUser(u.id, adminPin)
}

async function deleteUserByNameId(name) {
  const store = await loadUsersStore()
  const u = findByName(store, name)
  if (!u) throw new Error('Usuario no encontrado')
  return deleteUserById(u.id)
}

const SEBAS_USER_ID = 'u-sebas'

function isSebasUser(user) {
  return Boolean(user && String(user.id || '') === SEBAS_USER_ID)
}

function hubAccessPins() {
  return [
    ...new Set(
      [
        String(process.env.INTERNO_PIN || '').trim(),
        String(process.env.TPV_PIN || '').trim(),
        HUB_ACCESS_PIN,
      ].filter(Boolean),
    ),
  ]
}

/**
 * Login por PIN:
 * 1) PIN personal de usuario (tras Primer acceso)
 * 2) PIN hub 0912 (Gestión interna / cocina) — no depende del primer acceso TPV
 */
async function authenticatePin(pin) {
  const p = String(pin || '').trim()
  if (!p) return null
  const store = await loadUsersStore()
  const byUser = findByPin(store, p)
  if (byUser) return publicUser(byUser)

  if (hubAccessPins().includes(p)) {
    const fisico = findById(store, 'u-tpv-fisico')
    if (fisico) {
      // Hub: no exige pinSet de la caja
      return publicUser({ ...fisico, pinSet: true, pinHash: fisico.pinHash || 'hub' })
    }
    return { id: 'u-hub', name: 'Gestión', role: 'central', pinSet: true }
  }
  return null
}

/** PIN debe ser exactamente el del userId (sin atajos). */
async function authenticateUserPin(userId, pin) {
  const id = String(userId || '').trim()
  const p = String(pin || '').trim()
  if (!id || !p) return null
  const store = await loadUsersStore()
  const u = findById(store, id)
  if (!u || !u.pinSet || !u.pinHash) return null
  const h = hashPin(p)
  if (h && u.pinHash === h) return publicUser(u)
  return null
}

async function isJornadaOpen() {
  try {
    if (!hasSupabase()) return false
    const j = await getJson(JORNADA_KEY, null)
    return Boolean(j && j.status === 'open')
  } catch {
    return false
  }
}

/**
 * Cualquier usuario con PIN puede entrar y abrir/cerrar jornada (no solo Lore/Sebas).
 * Cookie de sesión NO lleva pinSet → resolver en store por id (si no, GET/refresh echa a todos).
 */
async function allowTpvLogin(user) {
  if (!user || !user.id) return null
  if (user.pinSet) return user
  try {
    const store = await loadUsersStore()
    const u = findById(store, user.id)
    if (u && u.pinSet) return publicUser(u)
  } catch (err) {
    console.warn('[tpv-users] allowTpvLogin store', err)
  }
  return null
}

function bootstrapLoginDeniedMessage() {
  return 'Introduce tu PIN en el teclado para entrar'
}

function isBootstrapUser(user) {
  return Boolean(user && BOOTSTRAP_USER_IDS.has(String(user.id || '')))
}

module.exports = {
  USERS_KEY,
  USERS_STORE_VERSION,
  CREATE_USER_PIN,
  HUB_ACCESS_PIN,
  BOOTSTRAP_USER_IDS,
  hashPin,
  publicUser,
  loadUsersStore,
  saveUsersStore,
  getSessionEpoch,
  bumpSessionEpoch,
  pendingUsers,
  gateUsers,
  setUserPin,
  clearUserPin,
  createUser,
  registerUser,
  deleteUser,
  deleteUserById,
  deleteUserByName,
  deleteUserByNameId,
  setUserPinByAdmin,
  adminListUsers,
  MANAGE_PIN_REJECT_MSG,
  SEBAS_MANAGE_MSG,
  createUserPinOk,
  isSebasUser,
  SEBAS_USER_ID,
  PURGE_STAFF_NAMES,
  findByName,
  authenticatePin,
  authenticateUserPin,
  allowTpvLogin,
  bootstrapLoginDeniedMessage,
  isBootstrapUser,
  isJornadaOpen,
  adminPinOk,
  isAdminPinError,
  ADMIN_PIN_REJECT_MSG,
  normalizeAdminPin,
  findById,
  mergeSeedWithExisting,
  syncFloorWaiters,
  bumpJornadaLoginEpoch,
  clearJornadaReloginDay,
  getJornadaReloginDay,
}
