import express from 'express'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const dataFile = path.join(root, 'data', 'reservas.json')
const encargosFile = path.join(root, 'data', 'encargos.json')
const staffFile = path.join(__dirname, 'staff.json')
const distDir = path.join(root, 'dist')
const PORT = Number(process.env.PORT || 8787)

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeReservas(items) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true })
  fs.writeFileSync(dataFile, JSON.stringify(items, null, 2))
}

function writeEncargos(items) {
  fs.mkdirSync(path.dirname(encargosFile), { recursive: true })
  fs.writeFileSync(encargosFile, JSON.stringify(items, null, 2))
}

function makeCodigo() {
  return `CT-${Math.floor(1000 + Math.random() * 9000)}`
}

function makeEncargoCodigo() {
  return `EC-${Math.floor(1000 + Math.random() * 9000)}`
}

function makeId() {
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function lanIPs() {
  const nets = os.networkInterfaces()
  const out = []
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address)
    }
  }
  return out
}

const app = express()
app.use(express.json({ limit: '1mb' }))

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: 'local', staff: 4 })
})

app.get('/api/staff', (_req, res) => {
  const staff = readJson(staffFile, [])
  res.json(staff.map(({ id, name }) => ({ id, name })))
})

app.post('/api/login', (req, res) => {
  const { staffId, pin } = req.body || {}
  const staff = readJson(staffFile, [])
  const user = staff.find((s) => s.id === staffId)
  if (!user || String(user.pin) !== String(pin ?? '')) {
    return res.status(401).json({ error: 'PIN incorrecto o persona no válida' })
  }
  res.json({ id: user.id, name: user.name })
})

app.get('/api/reservas', (_req, res) => {
  const items = readJson(dataFile, [])
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  res.json(items)
})

app.post('/api/reservas', (req, res) => {
  const body = req.body || {}
  if (!body.nombre || !String(body.nombre).trim()) {
    return res.status(400).json({ error: 'Nombre obligatorio' })
  }
  const now = new Date().toISOString()
  const rawOrigen = String(body.creadoPor || body.source || body.origen || 'personal').trim()
  const creadoPor = rawOrigen.toLowerCase() === 'web' ? 'web' : rawOrigen || 'personal'
  const item = {
    id: makeId(),
    codigo: makeCodigo(),
    nombre: String(body.nombre || body.name || '').trim(),
    telefono: String(body.telefono || body.phone || body.tel || '').trim(),
    fecha: String(body.fecha || body.date || now.slice(0, 10)).slice(0, 10),
    hora: String(body.hora || body.time || '14:00').slice(0, 5),
    personas: Math.max(
      1,
      Math.min(999, Number(body.personas ?? body.guests ?? body.pax) || 2),
    ),
    notas: String(body.notas || body.notes || '').trim(),
    estado: 'confirmada',
    createdAt: now,
    updatedAt: now,
    creadoPor,
  }
  const items = readJson(dataFile, [])
  items.unshift(item)
  writeReservas(items)

  if (creadoPor === 'web') {
    const alertsFile = path.join(root, 'data', 'tpv-reserva-alerts.json')
    const alerts = readJson(alertsFile, [])
    alerts.unshift({
      id: item.id,
      reservaId: item.id,
      codigo: item.codigo,
      nombre: item.nombre,
      telefono: item.telefono,
      fecha: item.fecha,
      hora: item.hora,
      personas: item.personas,
      notas: item.notas,
      message: `Nueva reserva web · ${item.nombre} · ${item.fecha} ${item.hora} · ${item.personas}p`,
      createdAt: now,
    })
    fs.mkdirSync(path.dirname(alertsFile), { recursive: true })
    fs.writeFileSync(alertsFile, JSON.stringify(alerts.slice(0, 30), null, 2))
  }

  res.status(201).json(item)
})

app.get('/api/reservas-alerts', (_req, res) => {
  const alertsFile = path.join(root, 'data', 'tpv-reserva-alerts.json')
  const alerts = readJson(alertsFile, [])
  res.json({ alerts, updatedAt: Date.now() })
})

app.post('/api/reservas-alerts', (req, res) => {
  const alertsFile = path.join(root, 'data', 'tpv-reserva-alerts.json')
  const body = req.body || {}
  const id = String(body.id || '').trim()
  let alerts = readJson(alertsFile, [])
  if (!id) alerts = []
  else alerts = alerts.filter((a) => a && a.id !== id)
  fs.mkdirSync(path.dirname(alertsFile), { recursive: true })
  fs.writeFileSync(alertsFile, JSON.stringify(alerts, null, 2))
  res.json({ ok: true, alerts, updatedAt: Date.now() })
})

app.patch('/api/reservas/:id', (req, res) => {
  const items = readJson(dataFile, [])
  const idx = items.findIndex((r) => r.id === req.params.id)
  if (idx < 0) return res.status(404).json({ error: 'No encontrada' })
  const patch = req.body || {}
  items[idx] = {
    ...items[idx],
    ...('estado' in patch ? { estado: patch.estado } : {}),
    ...('notas' in patch ? { notas: patch.notas } : {}),
    updatedAt: new Date().toISOString(),
  }
  writeReservas(items)
  res.json(items[idx])
})

app.get('/api/encargos', (_req, res) => {
  const items = readJson(encargosFile, [])
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  res.json(items)
})

app.post('/api/encargos', (req, res) => {
  const body = req.body || {}
  if (!body.nombre || !String(body.nombre).trim()) {
    return res.status(400).json({ error: 'Nombre obligatorio' })
  }
  const notas = String(body.notas || body.notes || body.detalle || '').trim()
  if (!notas) {
    return res.status(400).json({ error: 'Indica qué encargan (comida / detalle)' })
  }
  const now = new Date().toISOString()
  const rawOrigen = String(body.creadoPor || body.source || body.origen || 'personal').trim()
  const creadoPor = rawOrigen.toLowerCase() === 'web' ? 'web' : rawOrigen || 'personal'
  const item = {
    id: makeId(),
    codigo: makeEncargoCodigo(),
    kind: 'encargo',
    nombre: String(body.nombre || body.name || '').trim(),
    telefono: String(body.telefono || body.phone || body.tel || '').trim(),
    fecha: String(body.fecha || body.date || now.slice(0, 10)).slice(0, 10),
    hora: String(body.hora || body.time || '14:00').slice(0, 5),
    personas: Math.max(
      1,
      Math.min(999, Number(body.personas ?? body.guests ?? body.pax ?? body.raciones) || 1),
    ),
    notas,
    estado: 'confirmada',
    createdAt: now,
    updatedAt: now,
    creadoPor,
  }
  const items = readJson(encargosFile, [])
  items.unshift(item)
  writeEncargos(items)

  const alertsFile = path.join(root, 'data', 'tpv-reserva-alerts.json')
  const alerts = readJson(alertsFile, [])
  alerts.unshift({
    id: item.id,
    kind: 'encargo',
    encargoId: item.id,
    codigo: item.codigo,
    nombre: item.nombre,
    telefono: item.telefono,
    fecha: item.fecha,
    hora: item.hora,
    personas: item.personas,
    notas: item.notas,
    message: `Nuevo encargo · ${item.nombre} · ${item.fecha} ${item.hora} · ${item.personas}p`,
    createdAt: now,
  })
  fs.mkdirSync(path.dirname(alertsFile), { recursive: true })
  fs.writeFileSync(alertsFile, JSON.stringify(alerts.slice(0, 30), null, 2))

  res.status(201).json(item)
})

app.put('/api/encargos/:id', (req, res) => {
  const items = readJson(encargosFile, [])
  const idx = items.findIndex((r) => r.id === req.params.id)
  if (idx < 0) return res.status(404).json({ error: 'Encargo no encontrado' })
  const patch = req.body || {}
  const personasRaw = Number(patch.personas)
  const personas = Number.isFinite(personasRaw)
    ? Math.max(1, Math.min(999, Math.floor(personasRaw)))
    : undefined
  items[idx] = {
    ...items[idx],
    ...('nombre' in patch ? { nombre: patch.nombre } : {}),
    ...('telefono' in patch ? { telefono: patch.telefono } : {}),
    ...('fecha' in patch ? { fecha: patch.fecha } : {}),
    ...('hora' in patch ? { hora: patch.hora } : {}),
    ...(personas != null ? { personas } : {}),
    ...('notas' in patch ? { notas: patch.notas } : {}),
    ...('estado' in patch ? { estado: patch.estado } : {}),
    kind: 'encargo',
    updatedAt: new Date().toISOString(),
  }
  writeEncargos(items)
  res.json(items[idx])
})

if (fs.existsSync(distDir)) {
  app.use(express.static(distDir))
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (req.path.startsWith('/api')) return next()
    res.sendFile(path.join(distDir, 'index.html'))
  })
} else {
  app.get('/api/ready', (_req, res) => res.json({ build: false }))
  app.use((_req, res) => {
    res.status(503).type('html').send(`
      <h1>Casa Torino — servidor local</h1>
      <p>Falta el build. En el PC del bar ejecuta:</p>
      <pre>npm run build && npm run local</pre>
    `)
  })
}

app.listen(PORT, '0.0.0.0', () => {
  const ips = lanIPs()
  console.log('\nCasa Torino — SOLO LOCAL (no publicado)')
  console.log(`PC:     http://127.0.0.1:${PORT}`)
  for (const ip of ips) console.log(`Móvil:  http://${ip}:${PORT}  (misma WiFi)`)
  console.log('Personal: Lorena, Yuli, Dayana, Claribel · PIN 1234\n')
})
