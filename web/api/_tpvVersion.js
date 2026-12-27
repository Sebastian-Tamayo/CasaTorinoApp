/**
 * Versión mínima del cliente TPV (todos los navegadores / dispositivos).
 *
 * AL DESPLEGAR un cambio del TPV, subir el MISMO valor en:
 * 1) este archivo → required
 * 2) /tpv-version.json → required
 * 3) tpv.html → TPV_CLIENT_VERSION
 *
 * El aviso «Actualiza para seguir» llega solo (poll / SW / API), sin que
 * el usuario recargue a mano. Pulsar Actualizar confirma y recarga.
 */
/** Versión de despliegue única: la que ya tienen las apps instaladas del equipo. */
const required = '2026-12-27-tpv-gestion-usuarios-sebas'
const message =
  'Actualiza para seguir. En la app instalada: pulsa Actualizar (no hace falta reinstalar).'

/** Durante el rollout: no cortar mutaciones con 426 a quien ya pasó por estos builds. */
const ROLLOUT_ACCEPTED = new Set([
  required,
  '2026-12-27-tpv-mgmt-form-nombre',
  '2026-12-27-tpv-pwa-actualizar',
])

function forceInfo() {
  return { required, message }
}

function forcePayload() {
  return {
    error: 'update_required',
    tpvForce: forceInfo(),
  }
}

function clientVersionOk(req) {
  const v = String(
    (req && req.headers && req.headers['x-tpv-client-version']) || '',
  ).trim()
  return Boolean(v && (v === required || ROLLOUT_ACCEPTED.has(v)))
}

/** Solo mutaciones (POST): sin versión correcta → 426 */
function rejectIfClientOutdated(req, res) {
  if (clientVersionOk(req)) return false
  res.statusCode = 426
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(forcePayload()))
  return true
}

module.exports = {
  required,
  message,
  forceInfo,
  forcePayload,
  clientVersionOk,
  rejectIfClientOutdated,
  ROLLOUT_ACCEPTED,
}
