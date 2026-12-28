/**
 * Casa Torino TPV — Jornada / sesión de caja
 * Persistencia: Supabase ops_kv, clave `jornada`.
 *
 * GET  /api/tpv-jornada → estado actual + totales
 * POST /api/tpv-jornada → { action: 'start'|'end'|'sale'|'updateSale'|'updateLine'|'deleteSale'|'reset'|'setMenuCupo'|'adjustMenuCupoUsed' }
 *
 * - start: abre jornada (limpia ventas previas)
 * - end: cierra sesión y congela totales
 * - sale: registra un cobro (solo si status === 'open')
 * - updateSale / updateLine / deleteSale: corregir errores (open u ended)
 * - reset: borra jornada (tras confirmación en cliente)
 * - setMenuCupo: cupo diario de menús del día (limit / reset used)
 * - adjustMenuCupoUsed: ±used al añadir/quitar menú en cuenta (RMW atómico)
 */
const SYNC_KEY = process.env.TPV_SYNC_KEY || ''
const ITEM_KEY = 'jornada'
const SALES_MAX = 500
const { getJson, setJson, updateJson } = require('./_opsStore')
const { hasTpvSession } = require('./_tpvSession')
const { opsDayId } = require('./_opsDay')
const {
  buildActivityByHour,
  maybeTriggerWeeklyAfterSundayClose,
} = require('./_informeReports')
const tpvVersion = require('./_tpvVersion')
const {
  bumpJornadaLoginEpoch,
  bumpSessionEpoch,
  clearJornadaReloginDay,
} = require('./_tpvUsers')
const { cartQty } = require('./_tpvMerge')
const TPV_TABLES_KEY = 'tpv'

function cors(req, res) {
  const origin = req.headers.origin || '*'
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Tpv-Key, Cache-Control, X-Tpv-Client-Version',
  )
  res.setHeader('Cache-Control', 'no-store')
}

function emptyMenuCupo() {
  return { limit: null, used: 0, updatedAt: 0 }
}

function normalizeMenuCupo(raw) {
  const base = emptyMenuCupo()
  if (!raw || typeof raw !== 'object') return base
  let limit = raw.limit
  if (limit === '' || limit === undefined || limit === null) {
    limit = null
  } else {
    limit = Math.floor(Number(limit))
    if (!Number.isFinite(limit) || limit <= 0) limit = null
  }
  let used = Math.floor(Number(raw.used))
  if (!Number.isFinite(used) || used < 0) used = 0
  const updatedAt = Number(raw.updatedAt) || 0
  return { limit, used, updatedAt }
}

function emptyState() {
  return {
    kind: 'casa-torino-jornada',
    status: 'closed', // closed | open | ended
    startedAt: null,
    endedAt: null,
    sales: [],
    menuCupo: emptyMenuCupo(),
    updatedAt: 0,
  }
}

function authorized(req) {
  if (req.method === 'GET' || req.method === 'OPTIONS') return true
  if (hasTpvSession(req)) return true
  const key = req.headers['x-tpv-key']
  return Boolean(SYNC_KEY && key && key === SYNC_KEY)
}

async function readEdge() {
  // Cache corto en instancia warm — menos CPU Fluid en polls del TPV
  return getJson(ITEM_KEY, emptyState)
}

async function writeEdge(state) {
  await setJson(ITEM_KEY, state)
}

function madridMonthDay(ts) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = Object.fromEntries(
    fmt
      .formatToParts(new Date(ts))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  )
  return {
    dayKey: `${parts.year}-${parts.month}-${parts.day}`,
    monthKey: `${parts.year}-${parts.month}`,
  }
}

/**
 * Archiva UN cierre por jornada en ops_kv `cierres`.
 *
 * Día del informe = día operativo de cuando ABRIÓ la jornada (08:00 Madrid).
 * Ejemplo: abren sábado y cierran a las 00:30 → cuenta como sábado.
 * No se parte la jornada ni se mezcla con el domingo.
 */
async function archiveToCierres(stateWithTotals) {
  const startedAt = Number(stateWithTotals.startedAt) || null
  const endedAt = Number(stateWithTotals.endedAt) || Date.now()
  const sales = Array.isArray(stateWithTotals.sales)
    ? stateWithTotals.sales
    : []
  const dayKey = opsDayId(new Date(startedAt || endedAt))
  const monthKey = dayKey.slice(0, 7)
  const totals = stateWithTotals.totals || buildTotals(stateWithTotals)
  const activityByHour = buildActivityByHour(sales)
  const cierre = {
    id: `cierre-${startedAt || endedAt}`,
    source: 'tpv',
    startedAt,
    endedAt,
    dayKey,
    monthKey,
    totals,
    salesCount: sales.length,
    sales,
    salesPreview: sales.slice(-30).map((s) => ({
      id: s.id,
      at: s.at,
      mesa: s.mesa,
      total: s.total,
    })),
    activityByHour,
    updatedAt: Date.now(),
  }

  await updateJson(
    'cierres',
    () => ({ kind: 'casa-torino-cierres', items: [], updatedAt: 0 }),
    (store) => {
      let items = Array.isArray(store.items) ? store.items.slice() : []
      // Quitar variantes partidas antiguas de la misma jornada
      const prefix = `cierre-${startedAt || endedAt}`
      items = items.filter(
        (c) => c && c.id !== prefix && !String(c.id || '').startsWith(prefix + '-'),
      )
      items.push(cierre)
      items.sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0))
      while (items.length > 400) items.pop()
      return {
        kind: 'casa-torino-cierres',
        items,
        updatedAt: Date.now(),
      }
    },
  )
  return cierre
}

/** Alinea KDS con inicio/fin de jornada (RMW). Al start vacía cola e histórico. */
async function syncKitchenJornada(phase, state) {
  try {
    const jId = `j-${state.startedAt || Date.now()}`
    await updateJson(
      'kitchen',
      () => ({
        orders: [],
        lastCompleted: null,
        history: [],
        historyDay: null,
        jornadaId: null,
        jornadaStartedAt: null,
        pickups: [],
        updatedAt: 0,
      }),
      (kitchen) => {
        if (!Array.isArray(kitchen.orders)) kitchen.orders = []
        if (!Array.isArray(kitchen.history)) kitchen.history = []
        if (!Array.isArray(kitchen.pickups)) kitchen.pickups = []
        if (phase === 'start') {
          kitchen.orders = []
          kitchen.history = []
          kitchen.lastCompleted = null
          kitchen.pickups = []
          kitchen.historyDay = new Date(state.startedAt || Date.now())
            .toISOString()
            .slice(0, 10)
          kitchen.jornadaId = jId
          kitchen.jornadaStartedAt = Number(state.startedAt) || Date.now()
        } else if (phase === 'end') {
          kitchen.jornadaId = jId
          kitchen.historyDay =
            kitchen.historyDay || new Date().toISOString().slice(0, 10)
        }
        kitchen.updatedAt = Date.now()
        return kitchen
      },
    )
  } catch (err) {
    console.warn('[tpv-jornada] syncKitchen', err)
  }
}

async function getState() {
  try {
    const remote = await readEdge()
    if (remote && typeof remote === 'object') {
      return {
        ...emptyState(),
        ...remote,
        sales: Array.isArray(remote.sales) ? remote.sales : [],
        menuCupo: normalizeMenuCupo(remote.menuCupo),
      }
    }
  } catch (err) {
    console.warn('[tpv-jornada] readEdge', err)
  }
  return emptyState()
}

function round2(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return 0
  return Math.round(x * 100) / 100
}

function toCents(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return 0
  return Math.round(x * 100)
}

function fromCents(cents) {
  return Math.round(Number(cents) || 0) / 100
}

function normalizePaymentMethod(raw) {
  const pm = String(raw || '').toLowerCase()
  if (pm === 'tarjeta') return 'tarjeta'
  if (pm === 'mixto') return 'mixto'
  return 'efectivo'
}

/**
 * Ajusta el último pago para que la suma en céntimos == total.
 * Evita desfases de 1 céntimo por float.
 */
function reconcilePaymentsToTotal(payments, saleTotal) {
  const list = (payments || [])
    .map((p) => ({
      ...p,
      amount: round2(p.amount),
    }))
    .filter((p) => toCents(p.amount) > 0)
  if (!list.length) return list
  const target = toCents(saleTotal)
  let sum = list.reduce((a, p) => a + toCents(p.amount), 0)
  if (sum === target) return list
  const diff = target - sum
  // Solo corregimos micro-desfases (1–2 céntimos)
  if (Math.abs(diff) > 2) return list
  const last = list[list.length - 1]
  const nextCents = toCents(last.amount) + diff
  if (nextCents <= 0) return list
  last.amount = fromCents(nextCents)
  return list
}

/** Tras corregir líneas del ticket: reparte el nuevo total entre efectivo/tarjeta. */
function alignPaymentsToSaleTotal(payments, saleTotal) {
  const list = (payments || [])
    .map((p) => ({
      ...p,
      amount: round2(p.amount),
    }))
    .filter((p) => toCents(p.amount) > 0)
  const target = toCents(saleTotal)
  if (target <= 0) return []
  if (!list.length) return []
  const sum = list.reduce((a, p) => a + toCents(p.amount), 0)
  if (sum === target) return list
  if (Math.abs(sum - target) <= 2) return reconcilePaymentsToTotal(list, saleTotal)
  if (sum <= 0) return list
  const scaled = list.map((p) => ({
    ...p,
    amount: fromCents(Math.round((toCents(p.amount) / sum) * target)),
  }))
  return reconcilePaymentsToTotal(scaled, saleTotal)
}

/**
 * Pagos 1→N por venta. Compat: si no hay `payments`, usa paymentMethod + total.
 */
function normalizePayments(raw, saleTotal) {
  const out = []
  const list = Array.isArray(raw?.payments) ? raw.payments : []
  for (const p of list) {
    if (!p || typeof p !== 'object') continue
    const method = normalizePaymentMethod(p.method)
    if (method === 'mixto') continue
    const amount = round2(Number(p.amount))
    if (!Number.isFinite(amount) || toCents(amount) <= 0) continue
    out.push({
      id:
        String(p.id || '').slice(0, 64) ||
        'p-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6),
      method,
      amount,
    })
  }
  if (out.length) return alignPaymentsToSaleTotal(out, saleTotal)
  const pm = normalizePaymentMethod(raw?.paymentMethod)
  const method = pm === 'tarjeta' ? 'tarjeta' : 'efectivo'
  const amount = round2(Number(saleTotal) || 0)
  if (toCents(amount) > 0) {
    return [{ id: 'p-legacy', method, amount }]
  }
  return []
}

function derivePaymentMethod(payments) {
  const methods = [
    ...new Set(
      (payments || [])
        .map((p) => p.method)
        .filter((m) => m === 'efectivo' || m === 'tarjeta'),
    ),
  ]
  if (methods.length > 1) return 'mixto'
  if (methods[0] === 'tarjeta') return 'tarjeta'
  return 'efectivo'
}

function normalizeSale(raw) {
  if (!raw || typeof raw !== 'object') return null
  const linesIn = Array.isArray(raw.lines) ? raw.lines : []
  const lines = linesIn
    .map((l) => {
      if (!l || typeof l !== 'object') return null
      const qty = Math.max(0, Number(l.qty) || 0)
      const price = Number(l.price) || 0
      if (!qty || !Number.isFinite(price)) return null
      const catId = String(l.catId || '')
      const categoryType =
        catId === 'bebidas' || catId === 'cafes' || catId === 'postres' || catId === 'extras'
          ? 'bebida'
          : l.categoryType === 'bebida' || l.categoryType === 'comida'
            ? l.categoryType
            : 'comida'
      return {
        id: String(l.id || '').slice(0, 80),
        name: String(l.name || 'Producto').slice(0, 120),
        qty,
        price: round2(price),
        categoryType,
        catId: String(l.catId || '').slice(0, 40),
        catName: String(l.catName || '').slice(0, 60),
      }
    })
    .filter(Boolean)

  if (!lines.length) return null
  const total = round2(
    Number.isFinite(Number(raw.total))
      ? Number(raw.total)
      : lines.reduce((a, l) => a + l.qty * l.price, 0),
  )
  const tipRaw = Number(raw.tip)
  const tip =
    Number.isFinite(tipRaw) && tipRaw >= 0 ? round2(tipRaw) : 0
  const payments = normalizePayments(raw, total)
  const paymentMethod = derivePaymentMethod(payments)
  const waiterId = String(raw.waiterId || '').trim().slice(0, 64) || null
  const waiterName = String(raw.waiterName || '').trim().slice(0, 60) || null
  return {
    id:
      String(raw.id || '').slice(0, 64) ||
      's-' + Date.now() + '-' + Math.random().toString(16).slice(2, 8),
    at: Number(raw.at) || Date.now(),
    mesa: String(raw.mesa || '').slice(0, 8),
    total,
    base: Number.isFinite(Number(raw.base)) ? round2(Number(raw.base)) : undefined,
    iva: Number.isFinite(Number(raw.iva)) ? round2(Number(raw.iva)) : undefined,
    paymentMethod,
    payments,
    tip,
    waiterId,
    waiterName,
    lines,
  }
}

function buildTotals(state) {
  const sales = Array.isArray(state.sales) ? state.sales : []
  const byType = {
    comida: { qty: 0, total: 0 },
    bebida: { qty: 0, total: 0 },
  }
  const byCategory = {}
  const byProduct = {}
  const byPayment = {
    efectivo: { total: 0, tickets: 0 },
    tarjeta: { total: 0, tickets: 0 },
  }
  const byMesaMap = {}
  let tickets = 0
  let grand = 0
  let tipTotal = 0

  for (const sale of sales) {
    tickets += 1
    const saleTotal = Number(sale.total) || 0
    grand = round2(grand + saleTotal)
    tipTotal = round2(tipTotal + (Number(sale.tip) || 0))

    const mesaKey = String(sale.mesa || '').trim() || 'sin-mesa'
    if (!byMesaMap[mesaKey]) {
      byMesaMap[mesaKey] = {
        mesa: mesaKey === 'sin-mesa' ? '' : mesaKey,
        tickets: 0,
        total: 0,
        waiters: {},
      }
    }
    byMesaMap[mesaKey].tickets += 1
    byMesaMap[mesaKey].total = round2(byMesaMap[mesaKey].total + saleTotal)
    const wn = String(sale.waiterName || '').trim()
    if (wn) {
      byMesaMap[mesaKey].waiters[wn] = (byMesaMap[mesaKey].waiters[wn] || 0) + 1
    }

    const payments = normalizePayments(sale, saleTotal)
    const seen = { efectivo: false, tarjeta: false }
    if (payments.length) {
      for (const p of payments) {
        const pm = p.method === 'tarjeta' ? 'tarjeta' : 'efectivo'
        byPayment[pm].total = round2(byPayment[pm].total + (Number(p.amount) || 0))
        seen[pm] = true
      }
    } else {
      const pm = sale.paymentMethod === 'tarjeta' ? 'tarjeta' : 'efectivo'
      byPayment[pm].total = round2(byPayment[pm].total + saleTotal)
      seen[pm] = true
    }
    if (seen.efectivo) byPayment.efectivo.tickets += 1
    if (seen.tarjeta) byPayment.tarjeta.tickets += 1

    for (const l of sale.lines || []) {
      const ctype = l.categoryType === 'bebida' ? 'bebida' : 'comida'
      const lineTotal = round2((Number(l.qty) || 0) * (Number(l.price) || 0))
      byType[ctype].qty += Number(l.qty) || 0
      byType[ctype].total = round2(byType[ctype].total + lineTotal)

      const catKey = l.catId || (ctype === 'bebida' ? 'bebidas' : 'otros')
      const catName = l.catName || catKey
      if (!byCategory[catKey]) {
        byCategory[catKey] = { id: catKey, name: catName, qty: 0, total: 0, categoryType: ctype }
      }
      byCategory[catKey].qty += Number(l.qty) || 0
      byCategory[catKey].total = round2(byCategory[catKey].total + lineTotal)

      const pKey = l.id || l.name
      if (!byProduct[pKey]) {
        byProduct[pKey] = {
          id: l.id || pKey,
          name: l.name,
          qty: 0,
          total: 0,
          categoryType: ctype,
          catId: catKey,
        }
      }
      byProduct[pKey].qty += Number(l.qty) || 0
      byProduct[pKey].total = round2(byProduct[pKey].total + lineTotal)
    }
  }

  const byMesa = Object.values(byMesaMap)
    .map((row) => {
      const waiterNames = Object.keys(row.waiters || {}).sort(
        (a, b) => (row.waiters[b] || 0) - (row.waiters[a] || 0),
      )
      return {
        mesa: row.mesa,
        tickets: row.tickets,
        total: row.total,
        waiterName: waiterNames[0] || '',
        waiterNames,
      }
    })
    .sort((a, b) => {
      const na = Number(a.mesa) || 0
      const nb = Number(b.mesa) || 0
      if (na && nb && na !== nb) return na - nb
      return String(a.mesa).localeCompare(String(b.mesa), 'es')
    })

  return {
    tickets,
    total: grand,
    byType,
    byPayment,
    tipTotal,
    byCategory: Object.values(byCategory).sort((a, b) => b.total - a.total),
    byProduct: Object.values(byProduct).sort((a, b) => b.total - a.total),
    byMesa,
  }
}

function withTotals(state) {
  return { ...state, totals: buildTotals(state) }
}

module.exports = async function handler(req, res) {
  cors(req, res)
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    return res.end()
  }
  if (!authorized(req)) {
    res.statusCode = 401
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ error: 'unauthorized' }))
  }
  try {
    if (req.method === 'GET') {
      // Soft-force: el aviso viaja en la respuesta; no hace falta refrescar.
      const state = await getState()
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      return res.end(
        JSON.stringify({
          ...withTotals(state),
          tpvForce: tpvVersion.forceInfo(),
        }),
      )
    }

    if (req.method === 'POST') {
      if (tpvVersion.rejectIfClientOutdated(req, res)) return
      let body = {}
      try {
        body =
          typeof req.body === 'string'
            ? JSON.parse(req.body || '{}')
            : req.body || {}
      } catch {
        res.statusCode = 400
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ error: 'invalid json' }))
      }
      const action = String(body.action || '').toLowerCase()
      let state = await getState()
      const now = Date.now()

      // Cupo menús: set límite / reiniciar contador (RMW)
      if (action === 'setmenucupo' || action === 'set_menu_cupo') {
        const resetUsed = Boolean(body.resetUsed)
        let nextLimit = body.limit
        if (nextLimit === '' || nextLimit === undefined || nextLimit === null) {
          nextLimit = null
        } else {
          nextLimit = Math.floor(Number(nextLimit))
          if (!Number.isFinite(nextLimit) || nextLimit <= 0) nextLimit = null
        }
        try {
          state = await updateJson(ITEM_KEY, emptyState, (cur) => {
            const prev = normalizeMenuCupo(cur.menuCupo)
            const wasOff = prev.limit == null
            let used = prev.used
            if (nextLimit == null) {
              used = 0
            } else if (resetUsed || wasOff) {
              used = 0
            }
            return {
              ...cur,
              sales: Array.isArray(cur.sales) ? cur.sales : [],
              menuCupo: {
                limit: nextLimit,
                used,
                updatedAt: Date.now(),
              },
              updatedAt: Date.now(),
            }
          })
        } catch (err) {
          throw err
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify(withTotals(state)))
      }

      // Cupo menús: ±used al añadir/quitar (RMW atómico entre dispositivos)
      if (
        action === 'adjustmenucupoused' ||
        action === 'adjust_menu_cupo_used'
      ) {
        const delta = Math.trunc(Number(body.delta))
        if (!Number.isFinite(delta) || delta === 0) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({ error: 'delta inválido' }))
        }
        try {
          state = await updateJson(ITEM_KEY, emptyState, (cur) => {
            const cupo = normalizeMenuCupo(cur.menuCupo)
            if (cupo.limit == null) {
              return {
                ...cur,
                sales: Array.isArray(cur.sales) ? cur.sales : [],
                menuCupo: cupo,
              }
            }
            const nextUsed = cupo.used + delta
            if (delta > 0 && nextUsed > cupo.limit) {
              const err = new Error('Menús del día agotados')
              err.httpStatus = 409
              err.code = 'menu_cupo_agotado'
              err.state = cur
              throw err
            }
            return {
              ...cur,
              sales: Array.isArray(cur.sales) ? cur.sales : [],
              menuCupo: {
                limit: cupo.limit,
                used: Math.max(0, nextUsed),
                updatedAt: Date.now(),
              },
              updatedAt: Date.now(),
            }
          })
        } catch (err) {
          if (err.httpStatus) {
            res.statusCode = err.httpStatus
            res.setHeader('Content-Type', 'application/json')
            return res.end(
              JSON.stringify({
                error: err.message,
                code: err.code || undefined,
                ...withTotals(err.state || emptyState()),
              }),
            )
          }
          throw err
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify(withTotals(state)))
      }

      // Cobros concurrentes: mutar dentro de updateJson (no setJson a ciegas)
      if (action === 'sale') {
        const sale = normalizeSale(body.sale)
        if (!sale) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({ error: 'sale inválida' }))
        }
        try {
          state = await updateJson(ITEM_KEY, emptyState, (cur) => {
            if (cur.status !== 'open') {
              const err = new Error('Abre la jornada antes de registrar cobros')
              err.httpStatus = 409
              err.state = cur
              throw err
            }
            const sales = Array.isArray(cur.sales) ? cur.sales.slice() : []
            if (!sales.some((s) => s && s.id === sale.id)) sales.push(sale)
            while (sales.length > SALES_MAX) sales.shift()
            return { ...cur, sales, updatedAt: Date.now() }
          })
        } catch (err) {
          if (err.httpStatus) {
            res.statusCode = err.httpStatus
            res.setHeader('Content-Type', 'application/json')
            return res.end(
              JSON.stringify({
                error: err.message,
                ...withTotals(err.state || emptyState()),
              }),
            )
          }
          throw err
        }
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify(withTotals(state)))
      }

      if (action === 'start') {
        if (state.status === 'open') {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error: 'Ya hay una jornada abierta',
              ...withTotals(state),
            }),
          )
        }
        state = {
          kind: 'casa-torino-jornada',
          status: 'open',
          startedAt: now,
          endedAt: null,
          sales: [],
          menuCupo: emptyMenuCupo(),
          updatedAt: now,
        }
        try {
          await clearJornadaReloginDay()
        } catch (err) {
          console.warn('[tpv-jornada] clear relogin day', err)
        }
        await syncKitchenJornada('start', state)
      } else if (action === 'end') {
        if (state.status !== 'open') {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error: 'No hay jornada abierta para cerrar',
              ...withTotals(state),
            }),
          )
        }
        // No cerrar caja si quedan mesas con cuenta (ops_kv tpv)
        let pendingMesas = []
        try {
          const tpv = await getJson(TPV_TABLES_KEY, null)
          const tables =
            tpv && tpv.tables && typeof tpv.tables === 'object' ? tpv.tables : {}
          pendingMesas = Object.keys(tables)
            .map((id) => {
              const mid = String(id || '').trim()
              return { id: mid, qty: cartQty(tables[id]) }
            })
            .filter((x) => x.id && x.qty > 0)
            .sort(
              (a, b) =>
                Number(a.id) - Number(b.id) ||
                String(a.id).localeCompare(String(b.id), 'es'),
            )
            .map((x) => x.id)
        } catch (err) {
          console.warn('[tpv-jornada] pending mesas', err)
        }
        if (pendingMesas.length) {
          const list = pendingMesas.join(', ')
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error:
                pendingMesas.length === 1
                  ? `Hay 1 mesa pendiente de cerrar: ${list}. Cobra o vacía esa mesa antes de cerrar la jornada.`
                  : `Hay mesas pendientes de cerrar: ${list}. Revisa las mesas pendientes de cobro antes de cerrar la jornada.`,
              pendingMesas,
              ...withTotals(state),
            }),
          )
        }
        state = {
          ...state,
          status: 'ended',
          endedAt: now,
          updatedAt: now,
          sales: Array.isArray(state.sales) ? state.sales : [],
        }
        try {
          await bumpJornadaLoginEpoch()
        } catch (err) {
          console.warn('[tpv-jornada] bump relogin day', err)
        }
        // Echa a todos los TPV (invalida cookies vía sessionEpoch)
        try {
          await bumpSessionEpoch()
        } catch (err) {
          console.warn('[tpv-jornada] bumpSessionEpoch', err)
        }
        await syncKitchenJornada('end', state)
      } else if (action === 'updatesale' || action === 'update_sale') {
        // Corrección al final del día: permitir editar con jornada abierta O cerrada
        if (state.status !== 'open' && state.status !== 'ended') {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error: 'No hay jornada para corregir',
              ...withTotals(state),
            }),
          )
        }
        const sale = normalizeSale(body.sale)
        if (!sale || !sale.id) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({ error: 'sale inválida' }))
        }
        const sales = Array.isArray(state.sales) ? state.sales.slice() : []
        const idx = sales.findIndex((s) => s && s.id === sale.id)
        if (idx < 0) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({ error: 'Ticket no encontrado', ...withTotals(state) }),
          )
        }
        // Conservar hora y camarera originales si la corrección no las trae
        sale.at = Number(body.sale?.at) || sales[idx].at || sale.at
        if (!sale.waiterName && sales[idx].waiterName) {
          sale.waiterId = sales[idx].waiterId || null
          sale.waiterName = sales[idx].waiterName || null
        }
        sales[idx] = sale
        state = { ...state, sales, updatedAt: now }
      } else if (action === 'deletesale' || action === 'delete_sale') {
        if (state.status !== 'open' && state.status !== 'ended') {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error: 'No hay jornada para corregir',
              ...withTotals(state),
            }),
          )
        }
        const saleId = String(body.saleId || body.id || '').slice(0, 64)
        if (!saleId) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({ error: 'saleId requerido' }))
        }
        const sales = (Array.isArray(state.sales) ? state.sales : []).filter(
          (s) => s && s.id !== saleId,
        )
        state = { ...state, sales, updatedAt: now }
      } else if (action === 'updateline' || action === 'update_line') {
        // Cambiar cantidad/precio de un producto dentro de un ticket
        if (state.status !== 'open' && state.status !== 'ended') {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({
              error: 'No hay jornada para corregir',
              ...withTotals(state),
            }),
          )
        }
        const saleId = String(body.saleId || '').slice(0, 64)
        const lineId = String(body.lineId || body.productId || '').slice(0, 80)
        if (!saleId || !lineId) {
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json')
          return res.end(JSON.stringify({ error: 'saleId y lineId requeridos' }))
        }
        const sales = Array.isArray(state.sales) ? state.sales.slice() : []
        const idx = sales.findIndex((s) => s && s.id === saleId)
        if (idx < 0) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({ error: 'Ticket no encontrado', ...withTotals(state) }),
          )
        }
        const sale = { ...sales[idx], lines: (sales[idx].lines || []).slice() }
        const li = sale.lines.findIndex((l) => l && l.id === lineId)
        if (li < 0) {
          res.statusCode = 404
          res.setHeader('Content-Type', 'application/json')
          return res.end(
            JSON.stringify({ error: 'Producto no encontrado en el ticket', ...withTotals(state) }),
          )
        }
        const hasQty = body.qty !== undefined && body.qty !== null && body.qty !== ''
        const hasPrice = body.price !== undefined && body.price !== null && body.price !== ''
        let qty = hasQty ? Number(body.qty) : Number(sale.lines[li].qty)
        let price = hasPrice ? Number(body.price) : Number(sale.lines[li].price)
        if (!Number.isFinite(qty) || qty < 0) qty = 0
        if (!Number.isFinite(price) || price < 0) price = 0
        if (qty <= 0) {
          sale.lines.splice(li, 1)
        } else {
          sale.lines[li] = {
            ...sale.lines[li],
            qty: Math.round(qty),
            price: round2(price),
          }
        }
        if (!sale.lines.length) {
          sales.splice(idx, 1)
        } else {
          sale.total = round2(sale.lines.reduce((a, l) => a + l.qty * l.price, 0))
          // Recalcular base/IVA 10% hostelería
          sale.base = round2(sale.total / 1.1)
          sale.iva = round2(sale.total - sale.base)
          const paySource = {
            payments: sale.payments || sales[idx].payments,
            paymentMethod: sale.paymentMethod || sales[idx].paymentMethod,
          }
          sale.payments = alignPaymentsToSaleTotal(
            normalizePayments(paySource, Number(sales[idx].total) || sale.total),
            sale.total,
          )
          if (!sale.payments.length) {
            sale.payments = normalizePayments(paySource, sale.total)
          }
          sale.paymentMethod = derivePaymentMethod(sale.payments)
          sales[idx] = sale
        }
        state = { ...state, sales, updatedAt: now }
      } else if (action === 'reset') {
        state = { ...emptyState(), updatedAt: now }
      } else {
        res.statusCode = 400
        res.setHeader('Content-Type', 'application/json')
        return res.end(JSON.stringify({ error: 'action inválida' }))
      }

      await writeEdge(state)

      // Si la jornada está cerrada (fin de sesión o corrección), sincronizar al historial ERP
      let cierre = null
      let informeSemanal = null
      if (state.status === 'ended') {
        try {
          const full = withTotals(state)
          cierre = await archiveToCierres(full)
        } catch (err) {
          console.warn('[tpv-jornada] archive', err)
        }
        // Semanal principal: al cerrar la jornada abierta el domingo (opsDay domingo).
        // Backup lunes ~10:00 en ops-daily-purge (idempotente).
        if (action === 'end' && cierre) {
          try {
            informeSemanal = await maybeTriggerWeeklyAfterSundayClose({
              startedAt: state.startedAt,
            })
          } catch (err) {
            console.warn('[tpv-jornada] informe semanal', err)
            informeSemanal = {
              triggered: false,
              error: String(err && err.message ? err.message : err),
            }
          }
        } else if (action === 'end' && !cierre) {
          informeSemanal = {
            triggered: false,
            reason: 'archive_failed_skip_informe',
          }
        }
      }

      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json')
      return res.end(
        JSON.stringify({ ...withTotals(state), cierre, informeSemanal }),
      )
    }

    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ error: 'method not allowed' }))
  } catch (err) {
    console.error('[tpv-jornada]', err)
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json')
    return res.end(
      JSON.stringify({
        error: String(err && err.message ? err.message : err),
      }),
    )
  }
}

module.exports.alignPaymentsToSaleTotal = alignPaymentsToSaleTotal
module.exports.buildTotals = buildTotals
module.exports.normalizePayments = normalizePayments
