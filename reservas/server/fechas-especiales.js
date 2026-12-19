/** Nochebuena: sin reservas web de mesa (staff puede force:true). */
export const RESERVA_MESA_CERRADA = ['2026-12-24']

export function isReservaMesaCerrada(fecha) {
  const d = String(fecha || '').slice(0, 10)
  return RESERVA_MESA_CERRADA.includes(d)
}

export function mensajeReservaMesaCerrada(fecha) {
  if (!isReservaMesaCerrada(fecha)) return ''
  return 'Ya no quedan más reservas para el día 24. Puedes encargar comida para llevar en la web.'
}