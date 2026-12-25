/** Reglas fechas especiales (web + API reservas/encargos). Zona: Europe/Madrid. */

/** Sin reserva de mesa por web. */
export const RESERVA_MESA_CERRADA = [
  '2026-12-24',
  '2026-12-25',
  '2026-12-31',
  '2027-01-01',
]

/** Sin encargos web con recogida ese día. */
export const ENCARGO_WEB_CERRADA = ['2026-12-25']

/** Recogida / servicio 31-dic-2026 */
export const FECHA_NOCHEVIEJA = '2026-12-31'

/** Último día (inclusive) para encargar por web con recogida el 31 */
export const ENCARGO_31_PEDIDO_HASTA = '2026-12-26'

export function madridDayId(d = new Date()) {
  const dt = d instanceof Date ? d : new Date(d)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt)
}

export function isReservaMesaCerrada(fecha) {
  const day = String(fecha || '').slice(0, 10)
  return RESERVA_MESA_CERRADA.includes(day)
}

export function isEncargoWebCerrado(fecha) {
  const day = String(fecha || '').slice(0, 10)
  return ENCARGO_WEB_CERRADA.includes(day)
}

const RESERVA_CERRADA_LABEL = {
  '2026-12-24': 'el 24 de diciembre',
  '2026-12-25': 'el 25 de diciembre',
  '2026-12-31': 'el 31 de diciembre',
  '2027-01-01': 'el 1 de enero',
}

export function mensajeReservaMesaCerrada(fecha) {
  const day = String(fecha || '').slice(0, 10)
  if (!isReservaMesaCerrada(day)) return ''
  const label = RESERVA_CERRADA_LABEL[day] || 'ese día'
  const encargo =
    isEncargoWebCerrado(day) ?
      ' Tampoco aceptamos encargos para recoger ese día.'
    : ' Puedes encargar comida para llevar en la web.'
  return `No aceptamos reservas de mesa para ${label}.${encargo}`
}

export function mensajeEncargoWebCerrado(fecha) {
  const day = String(fecha || '').slice(0, 10)
  if (!isEncargoWebCerrado(day)) return ''
  const label = RESERVA_CERRADA_LABEL[day] || 'ese día'
  return `No aceptamos encargos por web con recogida ${label}. Llámanos o escríbenos por WhatsApp si necesitas ayuda.`
}

export function isNochevieja(fecha) {
  return String(fecha || '').slice(0, 10) === FECHA_NOCHEVIEJA
}

function minutesHm(hm) {
  const [hh, mm] = String(hm || '').split(':').map(Number)
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return NaN
  return hh * 60 + mm
}

/** null = usar horario habitual comida/cena (validar en cliente). */
export function isHoraReservaWebOk(fecha, hora) {
  if (!isNochevieja(fecha)) return null
  const m = minutesHm(hora)
  if (!Number.isFinite(m)) return false
  return m >= minutesHm('13:00') && m <= minutesHm('17:00')
}

export function mensajeReservaNocheviejaHora() {
  return 'El 31 de diciembre solo hay reservas de 13:00 a 17:00 (cocina abierta en ese horario).'
}

export function isEncargo31PedidoAbierto(now = new Date()) {
  return madridDayId(now) <= ENCARGO_31_PEDIDO_HASTA
}

export function encargoWebPermitido(fecha, now = new Date()) {
  if (isEncargoWebCerrado(fecha)) {
    return {
      ok: false,
      error: mensajeEncargoWebCerrado(fecha),
      encargoDiaCerrado: true,
    }
  }
  if (!isNochevieja(fecha)) return { ok: true }
  if (!isEncargo31PedidoAbierto(now)) {
    return {
      ok: false,
      error:
        'Los encargos con recogida el 31 solo se aceptan por web hasta el sábado 26 de diciembre inclusive. Llámanos o WhatsApp si necesitas ayuda.',
      encargo31Cerrado: true,
    }
  }
  return { ok: true }
}

export function validateEncargoHoraNochevieja(fecha, hora) {
  if (!isNochevieja(fecha)) return { ok: true }
  const m = minutesHm(hora)
  if (!Number.isFinite(m) || m > minutesHm('20:00')) {
    return {
      ok: false,
      error: 'La recogida el 31 puede ser hasta las 20:00.',
    }
  }
  return { ok: true }
}