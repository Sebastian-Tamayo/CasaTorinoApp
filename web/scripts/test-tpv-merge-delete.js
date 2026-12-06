#!/usr/bin/env node
/**
 * Regresión: borrar línea en un dispositivo NO debe resucitar desde otro.
 * También: add concurrente de otra línea sí se conserva.
 */
const assert = require('assert')
const {
  mergeCarts,
  mergeBusyTables,
  mergeTables,
  cartQty,
} = require('../api/_tpvMerge')

const now = Date.now()
const t0 = now - 5000
const t1 = now - 3000
const t2 = now - 1000

// 1) Borrado con tombstone gana
{
  const a = {
    cart: { cerveza: { qty: 1, price: 2, updatedAt: t0 } },
    removed: { sidra: t2 },
    updatedAt: t2,
  }
  const b = {
    cart: {
      cerveza: { qty: 1, price: 2, updatedAt: t0 },
      sidra: { qty: 1, price: 3, updatedAt: t0 },
    },
    removed: {},
    updatedAt: t1,
  }
  const m = mergeBusyTables(a, b, true)
  assert.strictEqual(m.cart.sidra, undefined, 'sidra borrada no debe volver')
  assert.ok(m.cart.cerveza, 'cerveza se conserva')
  assert.ok(m.removed.sidra >= t2, 'tombstone sidra')
}

// 2) Add concurrente: Sidra en B, cerveza nueva en A → ambas
{
  const a = {
    cart: { cerveza: { qty: 1, price: 2, addedAt: t2, updatedAt: t2 } },
    removed: {},
    updatedAt: t2,
  }
  const b = {
    cart: { sidra: { qty: 1, price: 3, addedAt: t1, updatedAt: t1 } },
    removed: {},
    updatedAt: t1,
  }
  const m = mergeBusyTables(a, b, true)
  assert.ok(m.cart.cerveza, 'cerveza nueva')
  assert.ok(m.cart.sidra, 'sidra concurrente no se pierde')
}

// 3) Vaciar mesa (incoming) más nuevo gana en servidor
{
  const server = {
    '12': {
      cart: { x: { qty: 2, price: 5, updatedAt: t0 } },
      removed: {},
      updatedAt: t1,
    },
  }
  const incoming = {
    '12': { cart: {}, removed: { x: t2 }, updatedAt: t2 },
  }
  const m = mergeTables(server, incoming, true)
  assert.strictEqual(cartQty(m.tables['12']), 0, 'mesa vaciada')
}

// 3b) Vacío viejo + preferIncoming NO debe borrar mesa más nueva en servidor
{
  const server = {
    '7': {
      cart: { x: { qty: 2, price: 5, updatedAt: t2 } },
      removed: {},
      updatedAt: t2,
    },
  }
  const incoming = {
    '7': { cart: {}, removed: {}, updatedAt: t0 },
  }
  const m = mergeTables(server, incoming, true)
  assert.strictEqual(
    cartQty(m.tables['7']),
    2,
    'vacío antiguo no pisa mesa viva aunque preferIncoming',
  )
}

// 4) mergeCarts directo
{
  const r = mergeCarts(
    { a: { qty: 1, updatedAt: t2 } },
    { a: { qty: 1, updatedAt: t0 }, b: { qty: 1, updatedAt: t0 } },
    { b: t2 },
    {},
    t2,
    t1,
  )
  assert.ok(r.cart.a)
  assert.strictEqual(r.cart.b, undefined)
  assert.ok(r.removed.b)
}

// 5) Regresión bocatas fantasma: mesa sigue editándose tras borrar una línea.
// El updatedAt de la mesa NO debe inflar la presencia de la línea borrada.
{
  const delAt = t1
  const later = t2
  const stale = {
    cart: {
      'picoteo-bocata': {
        id: 'picoteo-bocata',
        name: 'Bocata',
        qty: 1,
        addedAt: t0,
        updatedAt: t0,
      },
      'picoteo-empanada': {
        id: 'picoteo-empanada',
        name: 'Empanada',
        qty: 1,
        addedAt: later,
        updatedAt: later,
      },
    },
    removed: {},
    updatedAt: later,
  }
  const deleted = {
    cart: {
      'picoteo-empanada': {
        id: 'picoteo-empanada',
        name: 'Empanada',
        qty: 1,
        addedAt: later,
        updatedAt: later,
      },
    },
    removed: { 'picoteo-bocata': delAt },
    updatedAt: delAt,
  }
  const m = mergeBusyTables(stale, deleted, true)
  assert.strictEqual(
    m.cart['picoteo-bocata'],
    undefined,
    'bocata borrada no debe resucitar al añadir otro producto',
  )
  assert.ok(m.cart['picoteo-empanada'], 'empanada se conserva')
  assert.ok(m.removed['picoteo-bocata'] >= delAt, 'tombstone bocata')

  // Sin timestamps de línea (legado): tombstone también gana
  const legacy = {
    cart: {
      'picoteo-bocata': { id: 'picoteo-bocata', name: 'Bocata', qty: 1 },
      'picoteo-empanada': {
        id: 'picoteo-empanada',
        qty: 1,
        addedAt: later,
        updatedAt: later,
      },
    },
    removed: {},
    updatedAt: later,
  }
  const m2 = mergeBusyTables(legacy, deleted, true)
  assert.strictEqual(
    m2.cart['picoteo-bocata'],
    undefined,
    'bocata legado sin updatedAt tampoco resucita',
  )
}

// 6) sentQty: móvil B añade plato sin conocer el envío → no pisar sentQty=0
// (si no, «Enviar a cocina» reenvía toda la comanda y revive platos en KDS)
{
  const sent = {
    cart: {
      bandeja: {
        id: 'bandeja',
        name: 'Bandeja',
        qty: 2,
        sentQty: 2,
        categoryType: 'comida',
        updatedAt: t0,
        addedAt: t0,
      },
    },
    removed: {},
    updatedAt: t0,
  }
  const addMore = {
    cart: {
      bandeja: {
        id: 'bandeja',
        name: 'Bandeja',
        qty: 3,
        sentQty: 0,
        categoryType: 'comida',
        updatedAt: t2,
        addedAt: t0,
      },
      ensalada: {
        id: 'ensalada',
        name: 'Ensalada',
        qty: 1,
        sentQty: 0,
        categoryType: 'comida',
        updatedAt: t2,
        addedAt: t2,
      },
    },
    removed: {},
    updatedAt: t2,
  }
  const m = mergeBusyTables(sent, addMore, true)
  assert.strictEqual(m.cart.bandeja.qty, 3, 'qty nueva gana')
  assert.strictEqual(
    m.cart.bandeja.sentQty,
    2,
    'sentQty no se pierde (solo pendiente 1)',
  )
  assert.ok(m.cart.ensalada, 'plato nuevo se conserva')
  assert.strictEqual(m.cart.ensalada.sentQty, 0)
  const pendingBandeja = Math.max(
    0,
    Number(m.cart.bandeja.qty) - Number(m.cart.bandeja.sentQty),
  )
  assert.strictEqual(pendingBandeja, 1, 'solo 1 ud nueva a cocina')
}

// 7) Cobro remoto vs carrito local con updatedAt inflado (poll bump)
{
  const chargedAt = t1
  const charged = {
    cart: {},
    removed: { bandeja: chargedAt },
    cleared: true,
    waiterId: null,
    waiterName: null,
    updatedAt: chargedAt,
  }
  const ghost = {
    cart: {
      bandeja: {
        id: 'bandeja',
        qty: 2,
        updatedAt: t0,
        addedAt: t0,
      },
    },
    cleared: false,
    waiterId: 'u-aleja',
    waiterName: 'Aleja',
    updatedAt: t2, // más nuevo que el cobro (snapshot inflado)
  }
  const m = mergeBusyTables(charged, ghost, false)
  assert.strictEqual(cartQty(m), 0, 'no carrito fantasma tras cobro')
  assert.strictEqual(m.cleared, true)
  assert.ok(!m.waiterId, 'sin camarera')
}

console.log('OK test-tpv-merge-delete')
