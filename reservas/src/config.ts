/** Casa Torino — app online simple para 4 personas del personal */
export const BUSINESS = {
  name: 'Casa Torino',
  slogan: 'Sabor que deja huella',
  address: 'Ctra. Ceares, 67, Gijón',
  phone: '746 082 265',
  whatsapp: '34746082265',
  /** Tope reserva web pública (cliente). */
  maxPartySize: 20,
  minPartySize: 1,
  /**
   * Staff (página reservas): sin tope práctico — el trabajador pone el nº que haga falta.
   * Chips rápidos 1–12; el resto con el input numérico.
   */
  staffQuickPartySizes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12] as const,
} as const

/**
 * API en el mismo dominio (Vercel Serverless).
 */
export const ONLINE_API_BASE = '/api/reservas'

/**
 * PIN común del personal de reservas (alineado con hub interno).
 * Override build: VITE_STAFF_PIN en Vercel (proyecto reservas).
 */
export const STAFF_PIN =
  String(
    (typeof import.meta !== 'undefined' &&
      import.meta.env &&
      import.meta.env.VITE_STAFF_PIN) ||
      '0912',
  ).trim() || '0912'

/** 4 personas del equipo. PIN compartido = STAFF_PIN. */
export const STAFF = [
  { id: 'lorena', name: 'Lorena', pin: STAFF_PIN },
  { id: 'yuli', name: 'Yuli', pin: STAFF_PIN },
  { id: 'dayana', name: 'Dayana', pin: STAFF_PIN },
  { id: 'claribel', name: 'Claribel', pin: STAFF_PIN },
] as const

/** Gestión interna (hub del personal en la web). */
export const INTERNO_URL = 'https://casa-torino-web.vercel.app/interno.html' as const

export const STATUS_LABELS: Record<import('./types').ReservationStatus, string> = {
  confirmada: 'Confirmada',
  cancelada: 'Cancelada',
  completada: 'Hecha',
  no_show: 'No vino',
}
