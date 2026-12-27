#!/usr/bin/env node
/** Hash / auth local de usuarios TPV (sin Supabase) */
process.env.TPV_PIN = process.env.TPV_PIN || '9999'
process.env.TPV_SYNC_KEY = process.env.TPV_SYNC_KEY || 'test-sync-key'
const assert = require('assert')
const {
  hashPin,
  authenticatePin,
  authenticateUserPin,
  allowTpvLogin,
  loadUsersStore,
  setUserPin,
  clearUserPin,
  createUser,
  registerUser,
  deleteUser,
  deleteUserById,
  deleteUserByName,
  createUserPinOk,
  mergeSeedWithExisting,
  pendingUsers,
  gateUsers,
  BOOTSTRAP_USER_IDS,
  isBootstrapUser,
  adminPinOk,
  USERS_STORE_VERSION,
  CREATE_USER_PIN,
  HUB_ACCESS_PIN,
  getSessionEpoch,
} = require('../api/_tpvUsers')

assert.ok(hashPin('2908').length === 64, 'hash length')
assert.strictEqual(HUB_ACCESS_PIN, '0912', 'hub interno')
assert.strictEqual(CREATE_USER_PIN, '3212', 'PIN creación por defecto')

async function main() {
  assert.ok(await createUserPinOk('3212'))
  assert.ok(!(await createUserPinOk('2908')))
  const store = await loadUsersStore()
  assert.ok(store.storeVersion >= USERS_STORE_VERSION, 'store version')
  assert.ok(store.sessionEpoch > 0, 'session epoch')
  assert.ok(store.users.length >= 9, 'fisico + staff seed')
  // v8: NADIE tiene PIN al seed (incluido TPV FÍSICO)
  assert.ok(
    store.users.every((u) => !u.pinSet),
    'seed sin PINs',
  )
  assert.ok(store.users.some((u) => u.id === 'u-tpv-fisico' && !u.pinSet))

  const pending = pendingUsers(store)
  assert.ok(pending.some((u) => u.id === 'u-tpv-fisico'), 'fisico primer acceso')
  assert.ok(pending.some((u) => u.name === 'Sebas'), 'sebas primer acceso')
  assert.ok(pending.some((u) => u.name === 'Lore'), 'lore primer acceso')
  assert.ok(pending.some((u) => u.name === 'Ali'), 'ali primer acceso')

  const gate = gateUsers(store)
  assert.ok(gate.some((u) => u.id === 'u-tpv-fisico' && !u.pinSet))
  assert.ok(gate.some((u) => u.name === 'Sebas' && !u.pinSet))

  // Hub Gestión interna (0912) funciona sin primer acceso TPV
  const hub = await authenticatePin(HUB_ACCESS_PIN)
  assert.ok(hub && hub.id === 'u-tpv-fisico', 'hub 0912 sin pin personal')

  // PIN personal aún no: no autentica como usuario
  assert.strictEqual(await authenticatePin('2908'), null)
  assert.strictEqual(await authenticateUserPin('u-tpv-fisico', '2908'), null)

  // CREATE_USER_PIN sigue valiendo para alta (no es login de caja)
  assert.ok(await adminPinOk(CREATE_USER_PIN))

  const fisicoP = pending.find((u) => u.id === 'u-tpv-fisico')
  const fisico = await setUserPin(fisicoP.id, '2908')
  assert.ok(fisico.pinSet)
  assert.ok(await authenticatePin('2908'))
  assert.ok(await authenticateUserPin('u-tpv-fisico', '2908'))
  assert.ok(await allowTpvLogin(fisico))
  assert.ok(BOOTSTRAP_USER_IDS.has('u-tpv-fisico'))
  assert.ok(BOOTSTRAP_USER_IDS.has('u-lore') && BOOTSTRAP_USER_IDS.has('u-sebas'))
  assert.ok(await adminPinOk('2908'))

  const sebasP = pendingUsers(await loadUsersStore()).find((u) => u.name === 'Sebas')
  const sebas = await setUserPin(sebasP.id, '3212')
  assert.ok(sebas.pinSet)
  assert.ok(await allowTpvLogin(sebas))
  assert.ok(await authenticateUserPin('u-sebas', '3212'))
  assert.strictEqual(await authenticateUserPin('u-sebas', '2908'), null)

  const aliP = pendingUsers(await loadUsersStore()).find((u) => u.name === 'Ali')
  const ali = await setUserPin(aliP.id, '1111')
  assert.ok(await allowTpvLogin(ali), 'staff con PIN puede login TPV')
  // Cookie de sesión no lleva pinSet — debe resolver por id en store
  const fromCookie = await allowTpvLogin({ id: ali.id, name: ali.name, role: 'staff' })
  assert.ok(fromCookie && fromCookie.pinSet, 'allowTpvLogin sin pinSet en cookie')

  const migrated = mergeSeedWithExisting([
    ...(await loadUsersStore()).users,
    {
      id: 'u-juan-test',
      name: 'Juan',
      role: 'staff',
      pinHash: '',
      pinSet: false,
    },
    {
      id: 'u-custom-keep',
      name: 'PacoExtra',
      role: 'staff',
      pinHash: '',
      pinSet: false,
    },
  ])
  assert.ok(!migrated.some((u) => u.name === 'Juan'), 'purge Juan')
  assert.ok(migrated.some((u) => u.id === 'u-custom-keep'), 'migrate conserva custom')
  assert.ok(migrated.some((u) => u.id === 'u-tpv-fisico'), 'migrate conserva seed')

  const neu = await registerUser('NuevaReg', '5555', CREATE_USER_PIN)
  assert.ok(neu && neu.name === 'NuevaReg')
  assert.ok(await authenticateUserPin(neu.id, '5555'))
  const neuAdmin = await createUser('Nueva', CREATE_USER_PIN, '5566')
  assert.strictEqual(neuAdmin.pinSet, true, 'alta admin con PIN')
  await assert.rejects(
    () => registerUser('Otra', '12', CREATE_USER_PIN),
    /4 dígitos/,
    'registerUser exige PIN',
  )
  await assert.rejects(
    () => registerUser('SinPin', '3333', '0000'),
    /gestión incorrecto/,
    'registerUser exige PIN de gestión',
  )
  assert.ok(isBootstrapUser(fisico) && isBootstrapUser(sebas) && !isBootstrapUser(ali))
  assert.ok((await getSessionEpoch()) > 0)

  // clearPin → vuelve a primer acceso (como Shari tras PIN temporal)
  const cleared = await clearUserPin(ali.id, CREATE_USER_PIN)
  assert.strictEqual(cleared.pinSet, false, 'clearPin quita pinSet')
  assert.strictEqual(await authenticateUserPin(ali.id, '1111'), null)
  assert.ok(
    pendingUsers(await loadUsersStore()).some((u) => u.id === ali.id),
    'tras clearPin aparece en primer acceso',
  )
  await assert.rejects(
    () => clearUserPin(ali.id, '0000'),
    /encargado incorrecto/,
    'clearPin exige admin',
  )

  const juan = await createUser('JuanTest', CREATE_USER_PIN, '7777')
  const del = await deleteUserById(juan.id)
  assert.strictEqual(del.name, 'JuanTest')
  assert.ok(
    !(await loadUsersStore()).users.some((u) => u.id === juan.id),
    'deleteUser quita del store',
  )
  await assert.rejects(
    () => deleteUser('u-sebas', CREATE_USER_PIN),
    /No se puede borrar/,
  )

  const aliNamed = await createUser('Ali', CREATE_USER_PIN, '1111')
  assert.ok(aliNamed.pinSet && aliNamed.id === ali.id, 'asigna PIN a semilla sin PIN')
  assert.ok(await authenticateUserPin(ali.id, '1111'))

  console.log('OK test-tpv-users')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
