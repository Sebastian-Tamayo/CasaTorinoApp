#!/usr/bin/env node
/** Admin PIN: CREATE_USER_PIN y CARTA_EDIT_PIN distintos → ambos válidos (como Total día). */
const assert = require('assert')

process.env.TPV_PIN = '9999'
process.env.TPV_SYNC_KEY = 'test-sync-key'
process.env.CREATE_USER_PIN = '1111'
process.env.CARTA_EDIT_PIN = '2222'

const path = require.resolve('../api/_tpvUsers')
delete require.cache[path]
const { adminPinOk } = require('../api/_tpvUsers')

async function main() {
  assert.strictEqual(await adminPinOk('1111'), true, 'CREATE_USER_PIN')
  assert.strictEqual(await adminPinOk('2222'), true, 'CARTA_EDIT_PIN')
  assert.strictEqual(await adminPinOk('0000'), false)
  console.log('OK test-tpv-admin-pin-env')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})