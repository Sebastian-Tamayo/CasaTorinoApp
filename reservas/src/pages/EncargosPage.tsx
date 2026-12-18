import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { BUSINESS, ENCARGO_STATUS_LABELS } from '../config'
import {
  createEncargo,
  listEncargos,
  updateEncargo,
  updateEncargoStatus,
} from '../lib/api'
import { startEncargosLive } from '../lib/encargosLive'
import type { Encargo, ReservationStatus } from '../types'

function todayISO() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function formatFecha(iso: string) {
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return iso
  return `${d}/${m}`
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function defaultHora() {
  const now = new Date()
  const rounded = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5
  return `${pad2(Math.floor(rounded / 60) % 24)}:${pad2(rounded % 60)}`
}

function normalizeHora(raw: string) {
  let h = String(raw || '').trim()
  if (/^\d{1,2}$/.test(h)) h = `${pad2(Number(h))}:00`
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(h)) h = h.slice(0, 5)
  if (!/^\d{2}:\d{2}$/.test(h)) return ''
  const [hh, mm] = h.split(':').map(Number)
  if (hh > 23 || mm > 59) return ''
  return h
}

export function EncargosPage() {
  const { user, loading } = useAuth()
  const [items, setItems] = useState<Encargo[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingCodigo, setEditingCodigo] = useState<string | null>(null)
  const [nombre, setNombre] = useState('')
  const [telefono, setTelefono] = useState('')
  const [fecha, setFecha] = useState(todayISO())
  const [hora, setHora] = useState(defaultHora())
  const [personas, setPersonas] = useState(1)
  const [notas, setNotas] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [soloHoy, setSoloHoy] = useState(true)

  async function refresh() {
    setItems(await listEncargos())
  }

  const realtimeOkRef = useRef(false)

  useEffect(() => {
    if (!user) return
    void refresh().catch((err: unknown) =>
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los encargos'),
    )
    // Poll por API (service_role): no depende del SQL/RLS de ops_kv.
    // Realtime es bonus si 014 está aplicado; si no, poll corto igual cubre.
    const pollMs = () => {
      const hidden = typeof document !== 'undefined' && document.hidden
      if (realtimeOkRef.current) return hidden ? 10 * 60 * 1000 : 3 * 60 * 1000
      return hidden ? 45000 : 8000
    }
    let t = 0
    const schedule = () => {
      window.clearInterval(t)
      t = window.setInterval(() => {
        void refresh().catch(() => undefined)
      }, pollMs())
    }
    schedule()
    const stopLive = startEncargosLive({
      onItems: (next) => {
        // Solo aplicar pull directo si hay ítems o clave legible; si RLS bloquea, seguir con API.
        if (Array.isArray(next)) setItems(next)
      },
      onStatus: (ok) => {
        realtimeOkRef.current = ok
        schedule()
      },
    })
    const onVis = () => {
      schedule()
      if (!(typeof document !== 'undefined' && document.hidden)) {
        void refresh().catch(() => undefined)
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      stopLive()
      realtimeOkRef.current = false
    }
  }, [user])

  const lista = useMemo(() => {
    const hoy = todayISO()
    return items
      .filter((r) => (soloHoy ? r.fecha === hoy : true))
      .filter((r) => r.estado !== 'cancelada')
      .sort((a, b) => `${a.fecha}${a.hora}`.localeCompare(`${b.fecha}${b.hora}`))
  }, [items, soloHoy])

  function resetForm() {
    setEditingId(null)
    setEditingCodigo(null)
    setNombre('')
    setTelefono('')
    setNotas('')
    setPersonas(1)
    setHora(defaultHora())
    setFecha(todayISO())
  }

  function startEdit(r: Encargo) {
    setEditingId(r.id)
    setEditingCodigo(r.codigo)
    setNombre(r.nombre)
    setTelefono(r.telefono)
    setFecha(r.fecha)
    setHora(r.hora)
    setPersonas(r.personas)
    setNotas(r.notas)
    setError(null)
    setFlash(null)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!nombre.trim()) {
      setError('Pon el nombre del cliente.')
      return
    }
    if (!notas.trim()) {
      setError('Indica qué encargan (comida / detalle).')
      return
    }
    const horaNorm = normalizeHora(hora)
    if (!horaNorm) {
      setError('Pon una hora válida (ej. 13:30 o 20:00).')
      return
    }
    setSubmitting(true)
    try {
      if (editingId) {
        const r = await updateEncargo(editingId, {
          nombre: nombre.trim(),
          telefono: telefono.trim(),
          fecha,
          hora: horaNorm,
          personas,
          notas: notas.trim(),
        })
        setFlash(`✓ Actualizado · ${r.codigo} · ${r.nombre} · ${r.hora}`)
      } else {
        const r = await createEncargo({
          nombre: nombre.trim(),
          telefono: telefono.trim(),
          fecha,
          hora: horaNorm,
          personas,
          notas: notas.trim(),
          creadoPor: user?.name ?? 'personal',
        })
        setFlash(`✓ Encargo · ${r.codigo} · aviso en TPV · ${r.nombre}`)
      }
      resetForm()
      await refresh()
      window.setTimeout(() => setFlash(null), 3500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar')
    } finally {
      setSubmitting(false)
    }
  }

  async function setEstado(id: string, estado: ReservationStatus) {
    await updateEncargoStatus(id, { estado })
    if (editingId === id) resetForm()
    await refresh()
  }

  if (loading) {
    return (
      <main className="page">
        <div className="card center">Cargando…</div>
      </main>
    )
  }

  if (!user) return <Navigate to="/" replace />

  return (
    <main className="page page-encargos">
      <section className="card">
        <div className="section-head">
          <div>
            <h1>{editingId ? 'Editar encargo' : 'Nuevo encargo'}</h1>
            <p className="muted">
              Hola, {user.name}
              {editingCodigo ? ` · ${editingCodigo}` : ' · comida para llevar'}
            </p>
          </div>
          <div className="section-head-actions">
            {editingId && (
              <button className="btn btn-ghost" type="button" onClick={resetForm}>
                Cancelar
              </button>
            )}
            <Link className="btn btn-outline" to="/">
              Cambiar
            </Link>
          </div>
        </div>

        {flash && <div className="alert alert-ok">{flash}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <form className="quick-form" onSubmit={(e) => void onSubmit(e)}>
          <label>
            Nombre *
            <input
              autoFocus
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombre del cliente"
              autoComplete="off"
              required
            />
          </label>

          <label>
            Teléfono
            <input
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              placeholder="Opcional"
              inputMode="tel"
              autoComplete="off"
            />
          </label>

          <label>
            Qué encargan *
            <input
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Ej. 2 bandejas paisa, 4 tamales…"
              maxLength={200}
              required
            />
          </label>

          <div>
            <span className="field-label">Raciones / personas</span>
            <label className="party-free">
              <span className="sr-only">Número de raciones</span>
              <input
                type="number"
                min={BUSINESS.minPartySize}
                step={1}
                inputMode="numeric"
                value={personas}
                onChange={(e) => {
                  const n = Math.floor(Number(e.target.value))
                  setPersonas(Number.isFinite(n) && n >= 1 ? n : 1)
                }}
                required
                aria-label="Número de raciones"
              />
            </label>
            <div className="chip-row chip-row-party" aria-label="Atajos de raciones">
              {BUSINESS.staffQuickPartySizes.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`chip ${personas === n ? 'chip-on chip-encargo' : ''}`}
                  onClick={() => setPersonas(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="two-cols">
            <label>
              Día recogida
              <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
            </label>
            <label>
              Hora
              <input
                type="time"
                step={300}
                value={hora}
                onChange={(e) => setHora(e.target.value)}
                required
              />
              <span className="muted" style={{ display: 'block', marginTop: 4, fontSize: '0.78rem' }}>
                Cualquier hora de servicio / recogida
              </span>
            </label>
          </div>

          <button className="btn btn-encargo btn-lg" type="submit" disabled={submitting}>
            {submitting ? 'Guardando…' : editingId ? 'Guardar cambios' : 'Guardar encargo'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="section-head">
          <h2>{soloHoy ? 'Hoy' : 'Todos'}</h2>
          <button className="btn btn-ghost" type="button" onClick={() => setSoloHoy((v) => !v)}>
            {soloHoy ? 'Ver todos' : 'Solo hoy'}
          </button>
        </div>

        {lista.length === 0 && <p className="muted">No hay encargos{soloHoy ? ' para hoy' : ''}.</p>}

        <ul className="res-list">
          {lista.map((r) => (
            <li key={r.id} className={`res-item res-item-encargo ${editingId === r.id ? 'res-item-editing' : ''}`}>
              <div>
                <div className="res-title">
                  <b>
                    {formatFecha(r.fecha)} · {r.hora}
                  </b>{' '}
                  · {r.nombre} · {r.personas}p
                </div>
                <div className="muted small">
                  {r.codigo}
                  {r.telefono ? ` · ${r.telefono}` : ''}
                  {r.notas ? ` · ${r.notas}` : ''}
                  {r.creadoPor ? ` · por ${r.creadoPor}` : ''}
                  {' · '}
                  <span className={`badge badge-${r.estado}`}>{ENCARGO_STATUS_LABELS[r.estado]}</span>
                </div>
              </div>
              <div className="row-actions">
                {r.estado === 'confirmada' && (
                  <>
                    <button className="btn btn-outline" type="button" onClick={() => startEdit(r)}>
                      Editar
                    </button>
                    <button className="btn btn-ok" type="button" onClick={() => void setEstado(r.id, 'completada')}>
                      Entregado
                    </button>
                    <button className="btn btn-ghost" type="button" onClick={() => void setEstado(r.id, 'no_show')}>
                      No recogió
                    </button>
                    <button className="btn btn-danger" type="button" onClick={() => void setEstado(r.id, 'cancelada')}>
                      Anular
                    </button>
                  </>
                )}
                {r.telefono && (
                  <a
                    className="btn btn-outline"
                    href={`https://wa.me/34${r.telefono.replace(/\D/g, '').replace(/^34/, '')}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    WA
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <p className="footer-mini">
        {BUSINESS.name} · Encargos · {BUSINESS.address}
      </p>
    </main>
  )
}
