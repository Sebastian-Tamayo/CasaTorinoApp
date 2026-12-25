/**
 * Reglas web públicas (Madrid) — fiestas 2026.
 * - 24, 25, 31-dic y 1-ene: sin reservas mesa web.
 * - 31-dic: encargos (recogida) según plazo; no reserva mesa.
 */
;(function () {
  /** @type {string[]} YYYY-MM-DD */
  const RESERVA_CERRADA = [
    '2026-12-24',
    '2026-12-25',
    '2026-12-31',
    '2027-01-01',
  ]
  const ENCARGO_CERRADA = ['2026-12-25']
  const FECHA_NOCHEVIEJA = '2026-12-31'
  const ENCARGO_31_PEDIDO_HASTA = '2026-12-26'

  const MSGS = {
    reservaCerradaBase: 'No aceptamos reservas de mesa ese día.',
    reservaEncargoAlternativa:
      'No tenemos reservas, pero sí puedes encargar tu comida.',
    encargoSinLechona:
      'Para el día 24 no queda lechona. Puedes encargar el resto de platos.',
    encargoReservasCerradas:
      'Ese día no hay mesas por reserva web; los encargos para llevar sí están disponibles.',
    reservaNochevieja:
      'El 31 de diciembre cocina abierta de 13:00 a 17:00. Solo puedes reservar mesa en ese horario.',
    encargo31Pedido:
      'Encargar para recoger el 31: solo hasta el sábado 26 de diciembre (inclusive). Recogida el 31 hasta las 20:00.',
    encargo31Cerrado:
      'Ya no aceptamos encargos por web con recogida el 31 de diciembre. El plazo terminó el sábado 26.',
    encargoDiaCerrado:
      'No aceptamos encargos por web con recogida ese día. Llámanos o WhatsApp si necesitas ayuda.',
  }

  function madridDay(d) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d || new Date())
  }

  function minutesHm(hm) {
    const [hh, mm] = String(hm || '').split(':').map(Number)
    return hh * 60 + mm
  }

  const RESERVA_CERRADA_LABEL = {
    '2026-12-24': 'el 24 de diciembre',
    '2026-12-25': 'el 25 de diciembre',
    '2026-12-31': 'el 31 de diciembre',
    '2027-01-01': 'el 1 de enero',
  }

  function isReservaCerrada(fecha) {
    return RESERVA_CERRADA.includes(String(fecha || '').slice(0, 10))
  }

  function isEncargoCerrada(fecha) {
    return ENCARGO_CERRADA.includes(String(fecha || '').slice(0, 10))
  }

  function mensajeReservaCerrada(fecha) {
    const day = String(fecha || '').slice(0, 10)
    const label = RESERVA_CERRADA_LABEL[day] || 'ese día'
    const encargo = isEncargoCerrada(day) ?
      ' Tampoco aceptamos encargos para recoger ese día.'
    : ' Puedes encargar comida para llevar.'
    return `No aceptamos reservas de mesa para ${label}.${encargo}`
  }

  function isNochevieja(fecha) {
    return String(fecha || '').slice(0, 10) === FECHA_NOCHEVIEJA
  }

  function isEncargo31PedidoAbierto(now) {
    return madridDay(now) <= ENCARGO_31_PEDIDO_HASTA
  }

  function isHoraReservaNocheviejaOk(hora) {
    const m = minutesHm(hora)
    return m >= minutesHm('13:00') && m <= minutesHm('17:00')
  }

  function isHoraEncargoNocheviejaOk(hora) {
    const m = minutesHm(hora)
    return Number.isFinite(m) && m <= minutesHm('20:00')
  }

  window.CasaTorinoNavidad2026 = {
    RESERVA_CERRADA,
    FECHA_NOCHEVIEJA,
    ENCARGO_31_PEDIDO_HASTA,
    MSGS,
    isReservaCerrada,
    isEncargoCerrada,
    mensajeReservaCerrada,
    isNochevieja,
    isEncargo31PedidoAbierto,
    isHoraReservaNocheviejaOk,
    isHoraEncargoNocheviejaOk,
    madridDay,
  }
})()