/**
 * Realtime staff: postgres_changes en ops_kv key=encargos (0 Vercel).
 * Paralelo a reservasLive — no toca la clave `reservas`.
 */
import type { Encargo } from '../types'

const SB_URL = 'https://fpnjtgoxljqmwuukyrrm.supabase.co'
const SB_ANON = 'sb_publishable_A_zxEJjB3NN_hh8Qdu7ccQ_qhcWGoz0'
const ITEM_KEY = 'encargos'
const LIVE_CHANNEL = 'casa-torino-encargos-staff'
const SB_CDN =
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js'

type RemoteEncargo = Omit<Encargo, 'id' | 'kind'> & { _id?: string; id?: string; kind?: string }

type SbChannel = {
  on: (...args: unknown[]) => SbChannel
  subscribe: (cb: (status: string) => void) => unknown
}

type SbClient = {
  channel: (name: string, opts?: { config?: { broadcast?: { self?: boolean } } }) => SbChannel
  removeChannel?: (ch: SbChannel) => void
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: string,
      ) => {
        maybeSingle: () => Promise<{ data: { value?: unknown } | null; error: Error | null }>
      }
    }
  }
}

declare global {
  interface Window {
    supabase?: { createClient: (url: string, key: string, opts?: unknown) => SbClient }
    __casaTorinoSbClient?: SbClient
  }
}

function mapEncargo(raw: RemoteEncargo): Encargo {
  return {
    id: raw.id || raw._id || '',
    codigo: raw.codigo,
    nombre: raw.nombre,
    telefono: raw.telefono || '',
    fecha: raw.fecha,
    hora: raw.hora,
    personas: Number(raw.personas) || 1,
    notas: raw.notas || '',
    estado: raw.estado,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    creadoPor: raw.creadoPor || '',
    kind: 'encargo',
  }
}

function normalizeItems(value: unknown): Encargo[] {
  const raw = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items)
      ? ((value as { items: RemoteEncargo[] }).items)
      : []
  return raw
    .map((r) => mapEncargo(r as RemoteEncargo))
    .filter((r) => r.id)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

let sbClient: SbClient | null = null
let sbChannel: SbChannel | null = null
let started = false

async function ensureSb(): Promise<SbClient> {
  if (sbClient) return sbClient
  if (!window.supabase?.createClient) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = SB_CDN
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => reject(new Error('supabase-js'))
      document.head.appendChild(s)
    })
  }
  if (window.__casaTorinoSbClient) {
    sbClient = window.__casaTorinoSbClient
    return sbClient
  }
  sbClient = window.supabase!.createClient(SB_URL, SB_ANON, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { params: { eventsPerSecond: 4 } },
  })
  window.__casaTorinoSbClient = sbClient
  return sbClient
}

export async function pullEncargosFromOpsKv(): Promise<Encargo[]> {
  const c = await ensureSb()
  const { data, error } = await c.from('ops_kv').select('value').eq('key', ITEM_KEY).maybeSingle()
  if (error) throw error
  return normalizeItems(data?.value)
}

export type EncargosLiveHandlers = {
  onItems?: (items: Encargo[]) => void
  onStatus?: (ok: boolean) => void
}

/** Suscribe Realtime a ops_kv key=encargos. Devuelve cleanup. */
export function startEncargosLive(handlers: EncargosLiveHandlers): () => void {
  if (started) return () => undefined
  started = true
  let cancelled = false

  void (async () => {
    try {
      const c = await ensureSb()
      if (cancelled) return
      sbChannel = c.channel(LIVE_CHANNEL, {
        config: { broadcast: { self: false } },
      })
      const tick = () => {
        void pullEncargosFromOpsKv()
          .then((items) => {
            if (!cancelled) handlers.onItems?.(items)
          })
          .catch((err) => console.warn('[encargosLive] pull', err))
      }
      sbChannel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'ops_kv',
          filter: `key=eq.${ITEM_KEY}`,
        },
        tick,
      )
      sbChannel.subscribe((status) => {
        if (cancelled) return
        if (status === 'SUBSCRIBED') {
          handlers.onStatus?.(true)
          tick()
        } else if (
          status === 'CHANNEL_ERROR' ||
          status === 'TIMED_OUT' ||
          status === 'CLOSED'
        ) {
          handlers.onStatus?.(false)
        }
      })
    } catch (err) {
      console.warn('[encargosLive] realtime', err)
      if (!cancelled) handlers.onStatus?.(false)
    }
  })()

  return () => {
    cancelled = true
    started = false
    try {
      const ch = sbChannel
      sbChannel = null
      if (ch && sbClient?.removeChannel) sbClient.removeChannel(ch)
    } catch {
      /* ignore */
    }
    handlers.onStatus?.(false)
  }
}
