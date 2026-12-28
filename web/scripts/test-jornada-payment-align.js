#!/usr/bin/env node
/**
 * Corrección fin de turno: quitar producto debe restar efectivo/tarjeta.
 */
const assert = require('assert')
const path = require('path')

const root = path.join(__dirname, '..')
delete require.cache[require.resolve(path.join(root, 'api/tpv-jornada.js'))]
const {
  alignPaymentsToSaleTotal,
  buildTotals,
  normalizePayments,
} = require('../api/tpv-jornada.js')

const tarjetaOnly = normalizePayments(
  {
    paymentMethod: 'tarjeta',
    payments: [{ id: 'p1', method: 'tarjeta', amount: 50 }],
  },
  50,
)
let next = alignPaymentsToSaleTotal(tarjetaOnly, 40)
assert.strictEqual(next.length, 1)
assert.strictEqual(next[0].method, 'tarjeta')
assert.strictEqual(next[0].amount, 40)

const totals = buildTotals({
  sales: [
    {
      id: 's1',
      mesa: '5',
      total: 40,
      paymentMethod: 'tarjeta',
      payments: next,
      lines: [{ id: 'l1', name: 'Menú', qty: 2, price: 20, categoryType: 'comida' }],
    },
  ],
})
assert.strictEqual(totals.byPayment.tarjeta.total, 40)

const mixto = normalizePayments(
  {
    payments: [
      { id: 'p1', method: 'efectivo', amount: 30 },
      { id: 'p2', method: 'tarjeta', amount: 20 },
    ],
  },
  50,
)
next = alignPaymentsToSaleTotal(mixto, 40)
const tMix = buildTotals({
  sales: [
    {
      id: 's2',
      total: 40,
      paymentMethod: 'mixto',
      payments: next,
      lines: [{ id: 'l1', name: 'Caña', qty: 8, price: 5, categoryType: 'bebida' }],
    },
  ],
})
assert.strictEqual(tMix.byPayment.efectivo.total, 24)
assert.strictEqual(tMix.byPayment.tarjeta.total, 16)

console.log('OK test-jornada-payment-align')