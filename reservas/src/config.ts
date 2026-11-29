/** Casa Torino — app online simple para 4 personas del personal */
export const BUSINESS = {
  name: 'Casa Torino',
  slogan: 'Sabor que deja huella',
  address: 'Ctra. Ceares, 67, Gijón',
  phone: '746 082 265',
  whatsapp: '34746082265',
  maxPartySize: 20,
  minPartySize: 1,
} as const

/**
 * API en el mismo dominio (Vercel Serverless).
 */
export const ONLINE_API_BASE = '/api/reservas'

/** 4 personas del equipo. PIN interno (mismo que hub Gestión interna). */
export const STAFF = [
  { id: 'lorena', name: 'Lorena', pin: '0912' },
  { id: 'yuli', name: 'Yuli', pin: '0912' },
  { id: 'dayana', name: 'Dayana', pin: '0912' },
  { id: 'claribel', name: 'Claribel', pin: '0912' },
] as const

/** PIN común del personal de reservas (alineado con HUB_ACCESS_PIN / interno). */
export const STAFF_PIN = '0912' as const

/** Gestión interna (hub del personal en la web). */
export const INTERNO_URL = 'https://casa-torino-web.vercel.app/interno.html' as const

export const STATUS_LABELS: Record<import('./types').ReservationStatus, string> = {
  confirmada: 'Confirmada',
  cancelada: 'Cancelada',
  completada: 'Hecha',
  no_show: 'No vino',
}
