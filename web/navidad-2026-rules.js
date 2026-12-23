/**
 * Reglas web públicas (Madrid) — fiestas 2026.
 * - 24-dic: sin reservas mesa; encargos con aviso sin lechona.
 * - 31-dic: reservas solo 13:00–17:00; encargos para el 31 solo hasta el 26-dic inclusive.
 */
;(function () {
  /** @type {string} YYYY-MM-DD */
  const FECHA_CERRADA = '2026-12-24'
  const FECHA_NOCHEVIEJA = '2026-12-31'
  const ENCARGO_31_PEDIDO_HASTA = '2026-12-26'

  const MSGS = {
    reservaCerrada:
      'Ya no quedan más reservas para el día 24. No podemos aceptar más reservas de mesa ese día.',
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

  function isReservaCerrada(fecha) {
    return String(fecha || '').slice(0, 10) === FECHA_CERRADA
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
    FECHA_CERRADA,
    FECHA_NOCHEVIEJA,
    ENCARGO_31_PEDIDO_HASTA,
    MSGS,
    isReservaCerrada,
    isNochevieja,
    isEncargo31PedidoAbierto,
    isHoraReservaNocheviejaOk,
    isHoraEncargoNocheviejaOk,
    madridDay,
  }
})()