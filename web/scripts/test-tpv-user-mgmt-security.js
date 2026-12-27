#!/usr/bin/env node
/**
 * Gestión usuarios TPV: sin filtrar PIN de gestión en UI; solo Sebas + managePin en API.
 */
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const html = fs.readFileSync(path.join(root, 'tpv.html'), 'utf8')
const usersJs = fs.readFileSync(path.join(root, 'api/_tpvUsers.js'), 'utf8')
const authJs = fs.readFileSync(path.join(root, 'api/tpv-auth.js'), 'utf8')

const LEAK = /\b3212\b/

assert.ok(!LEAK.test(html), 'tpv.html no debe mostrar 3212')
assert.ok(
  !/PIN de creaci[oó]n/i.test(html) || !html.includes('3212'),
  'tpv.html sin PIN de creación + número',
)
assert.ok(!html.includes('No apareces'), 'sin alta en gate')
assert.ok(!html.includes('id="gateCreateUser"'), 'sin panel crear en gate')
assert.ok(!html.includes('primer acceso'), 'tpv.html sin texto primer acceso')
assert.ok(
  html.includes('Esta gestión la debe realizar Sebas') ||
    html.includes('gestión la debe realizar Sebas'),
  'aviso solo Sebas en gestión',
)
assert.ok(
  html.includes('Gestión de usuarios') || html.includes('Gesti'),
  'botón/modal gestión usuarios',
)
assert.ok(html.includes('btnTpvUserMgmt'), 'botón gestión id')
assert.ok(
  /id="tpvMgmtName"[^>]*inputmode="text"/.test(html),
  'campo nombre con teclado texto',
)
assert.ok(
  html.includes('id="tpvMgmtUserPin"') && html.includes('id="tpvMgmtUserPin2"'),
  'dos campos PIN usuario',
)

assert.ok(
  !/Necesitas el PIN 3212/.test(usersJs),
  '_tpvUsers errores sin número',
)
assert.ok(usersJs.includes('PIN de gestión incorrecto'), 'mensaje genérico gestión')

assert.ok(authJs.includes('listUsersAdmin'), 'API lista admin')
assert.ok(authJs.includes('SEBAS_MANAGE_MSG'), 'API gestión Sebas')
assert.ok(usersJs.includes('Esta gestión la debe realizar Sebas'), 'mensaje Sebas en servidor')

process.env.TPV_SYNC_KEY = process.env.TPV_SYNC_KEY || 'test-sync-key-mgmt'
delete require.cache[require.resolve('../api/_tpvUsers.js')]
const users = require('../api/_tpvUsers.js')
const {
  loadUsersStore,
  createUser,
  deleteUserById,
  setUserPinByAdmin,
  adminListUsers,
  createUserPinOk,
  isSebasUser,
  upsertUserWithPin,
  USERS_STORE_VERSION,
} = users

;(async () => {
  assert.ok(USERS_STORE_VERSION >= 11)
  assert.ok(await createUserPinOk('3212'))
  assert.ok(!(await createUserPinOk('0000')))

  const store = await loadUsersStore()
  const ali = (store.users || []).find((u) => u.id === 'u-ali')
  if (ali && ali.pinSet) {
    await setUserPinByAdmin(ali.id, '2468')
  }

  try {
    await createUser('TestMgmt', '0000', '1111')
    assert.fail('createUser con pin gestión malo')
  } catch (e) {
    assert.ok(/gestión incorrecto/i.test(String(e.message)))
    assert.ok(!LEAK.test(String(e.message)))
  }

  const created = await createUser('ZetaTest', '3212', '4321')
  assert.ok(created.pinSet)

  const list = adminListUsers(await loadUsersStore())
  const row = list.find((u) => u.name === 'ZetaTest')
  assert.ok(row, 'en lista admin')
  assert.strictEqual(row.pinDisplay, '4321')

  await deleteUserById(row.id)
  console.log('OK test-tpv-user-mgmt-security')
})().catch((err) => {
  console.error(err)
  process.exit(1)
})