/**
 * Reglas web públicas (Madrid) — Nochebuena 2026.
 * Reservas de mesa cerradas el 24; encargos abiertos con aviso sin lechona.
 */
;(function () {
  /** @type {string} YYYY-MM-DD */
  const FECHA_CERRADA = '2026-12-24'

  const MSGS = {
    reservaCerrada:
      'Ya no quedan más reservas para el día 24. No podemos aceptar más reservas de mesa ese día.',
    reservaEncargoAlternativa:
      'No tenemos reservas, pero sí puedes encargar tu comida.',
    encargoSinLechona:
      'Para el día 24 no queda lechona. Puedes encargar el resto de platos.',
    encargoReservasCerradas:
      'Ese día no hay mesas por reserva web; los encargos para llevar sí están disponibles.',
  }

  function isReservaCerrada(fecha) {
    return String(fecha || '').slice(0, 10) === FECHA_CERRADA
  }

  window.CasaTorinoNavidad2026 = {
    FECHA_CERRADA,
    MSGS,
    isReservaCerrada,
  }
})()