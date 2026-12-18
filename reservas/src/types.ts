export type ReservationStatus = 'confirmada' | 'cancelada' | 'completada' | 'no_show'

export type StaffMode = 'reservas' | 'encargos'

export interface Reservation {
  id: string
  codigo: string
  nombre: string
  telefono: string
  fecha: string
  hora: string
  personas: number
  notas: string
  estado: ReservationStatus
  createdAt: string
  updatedAt: string
  creadoPor: string
  /** Solo encargos (store paralelo). Reservas legacy no llevan kind. */
  kind?: 'encargo'
}

export type Encargo = Reservation & { kind: 'encargo' }

export interface StaffUser {
  id: string
  name: string
}
