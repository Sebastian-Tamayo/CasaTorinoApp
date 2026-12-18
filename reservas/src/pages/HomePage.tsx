import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { fetchStaffDirectory } from '../lib/api'
import type { StaffUser } from '../types'

/**
 * Entrada única: PIN → elegir Reserva o Encargo.
 * Las reservas en producción no se tocan; encargos van a store paralelo.
 */
export function HomePage() {
  const { user, loading, login } = useAuth()
  const [searchParams] = useSearchParams()
  const [directory, setDirectory] = useState<StaffUser[]>([])
  const [staffId, setStaffId] = useState('lorena')
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void fetchStaffDirectory().then((list) => {
      setDirectory(list)
      if (list[0]) setStaffId(list[0].id)
    })
  }, [])

  async function onLogin(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await login(staffId, pin)
      setPin('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo entrar')
    }
  }

  if (loading) {
    return (
      <main className="page">
        <div className="card center">Cargando…</div>
      </main>
    )
  }

  if (!user) {
    return (
      <main className="page">
        <div className="card login-box">
          <img src="/logo.jpg" alt="Casa Torino" />
          <h1>Casa Torino</h1>
          <p className="muted">Reservas y encargos · elige tu nombre y el PIN</p>
          {error && <div className="alert alert-error">{error}</div>}
          <form className="quick-form" onSubmit={(e) => void onLogin(e)}>
            <label>
              Quién eres
              <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                {directory.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              PIN
              <input
                type="password"
                inputMode="numeric"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="PIN (4 dígitos)"
                autoComplete="current-password"
                required
              />
            </label>
            <button className="btn btn-gold btn-lg" type="submit">
              Entrar
            </button>
          </form>
          <p className="muted small" style={{ marginTop: '0.75rem' }}>
            Mismo PIN que Gestión interna (hub).
          </p>
        </div>
      </main>
    )
  }

  // Deep link: ?mode=reservas|encargos
  const mode = searchParams.get('mode')
  if (mode === 'reservas') return <Navigate to="/reservas" replace />
  if (mode === 'encargos') return <Navigate to="/encargos" replace />

  return (
    <main className="page">
      <section className="card">
        <div className="section-head">
          <div>
            <h1>¿Qué vas a gestionar?</h1>
            <p className="muted">Hola, {user.name} · elige una opción</p>
          </div>
        </div>
        <div className="mode-grid">
          <Link className="mode-card mode-reservas" to="/reservas">
            <span className="mode-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <path d="M16 2v4M8 2v4M3 10h18" />
              </svg>
            </span>
            <strong>Reservas</strong>
            <span>Mesas del día · clientes que vienen a comer</span>
          </Link>
          <Link className="mode-card mode-encargos" to="/encargos">
            <span className="mode-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 2h12l1 7H5L6 2z" />
                <path d="M5 9v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
                <path d="M10 14h4" />
              </svg>
            </span>
            <strong>Encargos</strong>
            <span>Comida para llevar / encargos internos</span>
          </Link>
        </div>
      </section>
    </main>
  )
}
