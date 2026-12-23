/**
 * Encargos de comida (staff interno).
 * Store paralelo a reservas (ops_kv key `encargos`) — no migra ni mezcla reservas.
 *
 * GET  → lista
 * POST → crear + aviso TPV (color distinto, kind: encargo)
 */
import { randomUUID } from 'node:crypto'
import {
  encargoWebPermitido,
  validateEncargoHoraNochevieja,
} from '../server/fechas-especiales.js'
import {
  cors,
  listEncargos,
  createEncargo,
  pushTpvReservaAlert,
} from '../server/reservas-store.js'

function normalizeEncargoFields(body) {
  const now = new Date().toISOString()
  const nombre = String(body.nombre || body.name || '').trim()
  const telefono = String(body.telefono || body.phone || body.tel || '')
    .trim()
    .replace(/\s+/g, ' ')
  const fecha = String(body.fecha || body.date || now.slice(0, 10)).slice(0, 10)
  let hora = String(body.hora || body.time || '14:00').trim()
  if (/^\d{1,2}$/.test(hora)) hora = `${hora.padStart(2, '0')}:00`
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(hora)) hora = hora.slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(hora)) hora = '14:00'
  const notas = String(body.notas || body.notes || body.detalle || body.comentario || '').trim()
  const rawOrigen = String(body.creadoPor || body.source || body.origen || 'personal').trim()
  const creadoPor = rawOrigen.toLowerCase() === 'web' ? 'web' : rawOrigen || 'personal'
  const personas = Math.max(
    1,
    Math.min(999, Number(body.personas ?? body.guests ?? body.pax ?? body.raciones) || 1),
  )
  return { nombre, telefono, fecha, hora, personas, notas, creadoPor, now }
}

function telefonoWebValido(tel) {
  const digits = String(tel || '').replace(/\D/g, '')
  return digits.length >= 9
}

export default async function handler(req, res) {
  cors(res)
  if (req.method === 'OPTIONS') return res.status(200).end()

  try {
    if (req.method === 'GET') {
      const items = await listEncargos()
      items.sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
      )
      return res.status(200).json(items)
    }

    if (req.method === 'POST') {
      const body =
        typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}
      const fields = normalizeEncargoFields(body)
      if (!fields.nombre) {
        return res.status(400).json({ error: 'Nombre obligatorio' })
      }
      if (!fields.notas) {
        return res.status(400).json({ error: 'Indica qué encargan (comida / detalle)' })
      }
      const { nombre, telefono, fecha, hora, personas, notas, creadoPor, now } = fields

      if (!body.force && creadoPor === 'web') {
        if (!telefonoWebValido(telefono)) {
          return res.status(400).json({
            error:
              'El teléfono es obligatorio en encargos web (mínimo 9 dígitos). Lo necesitamos para la señal al restaurante.',
          })
        }
        const gate = encargoWebPermitido(fecha)
        if (!gate.ok) {
          return res.status(403).json({
            error: gate.error,
            encargo31Cerrado: Boolean(gate.encargo31Cerrado),
          })
        }
        const horaGate = validateEncargoHoraNochevieja(fecha, hora)
        if (!horaGate.ok) {
          return res.status(400).json({ error: horaGate.error })
        }
      }

      const item = {
        id: randomUUID(),
        codigo: `EC-${Math.floor(1000 + Math.random() * 9000)}`,
        kind: 'encargo',
        nombre,
        telefono,
        fecha,
        hora,
        personas,
        notas,
        estado: 'confirmada',
        createdAt: now,
        updatedAt: now,
        creadoPor,
      }
      const saved = await createEncargo(item)

      // Aviso TPV con kind encargo (color distinto a reserva web)
      try {
        await pushTpvReservaAlert({
          id: saved.id,
          kind: 'encargo',
          reservaId: saved.id,
          encargoId: saved.id,
          codigo: saved.codigo,
          nombre: saved.nombre,
          telefono: saved.telefono,
          fecha: saved.fecha,
          hora: saved.hora,
          personas: saved.personas,
          notas: saved.notas || '',
          message: `Nuevo encargo · ${saved.nombre} · ${saved.fecha} ${saved.hora} · ${saved.personas}p`,
          createdAt: saved.createdAt || now,
        })
      } catch (alertErr) {
        console.warn('[encargos] tpv alert', alertErr)
      }

      return res.status(201).json(saved)
    }

    return res.status(405).json({ error: 'Método no permitido' })
  } catch (err) {
    console.error('[encargos]', err)
    return res.status(500).json({
      error: 'Error del servidor de encargos',
      detail: String(err && err.message ? err.message : err),
    })
  }
}
