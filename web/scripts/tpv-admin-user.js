/**
 * Admin usuarios TPV en ops_kv (tpv_users). Fuera de horario de servicio.
 * Desde web/ con .env (SUPABASE_URL + SERVICE_ROLE):
 *
 *   node scripts/tpv-admin-user.js list
 *   node scripts/tpv-admin-user.js delete Juan
 *   node scripts/tpv-admin-user.js delete --id u-juan-xxxx
 *
 * PIN admin: CREATE_USER_PIN en Vercel o variable CREATE_USER_PIN en .env local.
 */
const {
  loadUsersStore,
  deleteUser,
  deleteUserByName,
  pendingUsers,
  CREATE_USER_PIN,
} = require('../api/_tpvUsers')

async function main() {
  const cmd = String(process.argv[2] || '').trim().toLowerCase()
  if (!cmd) {
    console.error(
      'Uso: list | delete <nombre> | delete --id <userId>',
    )
    process.exit(1)
  }
  const store = await loadUsersStore()
  if (cmd === 'list') {
    const pending = pendingUsers(store)
    console.log('storeVersion', store.storeVersion, 'users', store.users.length)
    for (const u of store.users) {
      const p = u.pinSet ? 'PIN ok' : 'sin PIN'
      console.log(`- ${u.name} (${u.id}) · ${p}`)
    }
    console.log('--- pendientes primer acceso:', pending.length)
    pending.forEach((u) => console.log(`  · ${u.name} (${u.id})`))
    return
  }
  if (cmd === 'delete') {
    const pin = String(process.env.CREATE_USER_PIN || CREATE_USER_PIN || '').trim()
    if (!pin) {
      console.error('Falta CREATE_USER_PIN en .env')
      process.exit(1)
    }
  } else {
    console.error('Comando desconocido:', cmd)
    process.exit(1)
  }
  if (process.argv[3] === '--id') {
    const id = String(process.argv[4] || '').trim()
    if (!id) {
      console.error('Falta userId tras --id')
      process.exit(1)
    }
    const removed = await deleteUser(id, pin)
    console.log('OK eliminado', removed.id, removed.name)
    return
  }
  const name = String(process.argv[3] || '').trim()
  if (!name) {
    console.error('Indica el nombre (ej. Juan)')
    process.exit(1)
  }
  const removed = await deleteUserByName(name, pin)
  console.log('OK eliminado', removed.id, removed.name)
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})