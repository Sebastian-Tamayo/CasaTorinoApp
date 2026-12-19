/**
 * Versión mínima del cliente Cocina (PWA / todos los navegadores).
 *
 * AL DESPLEGAR un cambio de cocina, subir el MISMO valor en:
 * 1) este archivo → required
 * 2) /cocina-version.json → required
 * 3) cocina.html → COCINA_CLIENT_VERSION
 *
 * ⚠️ NUNCA usar rejectIfClientOutdated en POST create/ackPickup/syncJornada
 * de /api/kitchen: el TPV envía comandas sin X-Cocina-Client-Version.
 * Si se bloquea, las comandas no llegan a cocina. El aviso va por poll/SW.
 */
const required = '2026-12-19-cocina-two-tones'
const message = 'Actualiza — mismo tono comanda que TPV (alert-tones.js)'

function forceInfo() {
  return { required, message }
}

function forcePayload() {
  return {
    error: 'update_required',
    cocinaForce: forceInfo(),
  }
}

function clientVersionOk(req) {
  const v = String(
    (req && req.headers && req.headers['x-cocina-client-version']) || '',
  ).trim()
  return Boolean(v && v === required)
}

function rejectIfClientOutdated(req, res) {
  if (clientVersionOk(req)) return false
  res.statusCode = 426
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(forcePayload()))
  return true
}

/** Ticket visible en el panel aunque el cliente sea antiguo (sin overlay). */
function forceNoticeOrder() {
  const now = new Date().toISOString()
  return {
    id: '__cocina_force_update__',
    mesa: 'APP',
    createdAt: now,
    notes: message,
    kind: 'force_update',
    status: 'alert',
    items: [
      {
        name: 'ACTUALIZA PARA SEGUIR',
        qty: 1,
        note: 'Pulsa Actualizar en pantalla',
      },
    ],
  }
}

module.exports = {
  required,
  message,
  forceInfo,
  forcePayload,
  clientVersionOk,
  rejectIfClientOutdated,
  forceNoticeOrder,
}
