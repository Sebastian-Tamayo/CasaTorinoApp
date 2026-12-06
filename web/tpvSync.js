/**
 * Casa Torino TPV — sync mesas móvil ↔ PC
 * - Lectura/escritura DIRECTA a Supabase ops_kv (NO quema invocaciones Vercel Hobby)
 * - Broadcast Realtime para pull al instante; poll solo como respaldo
 * - /api/tpv-sync queda como fallback; auth PIN sigue en Vercel (poco frecuente)
 */
(() => {
  const API_URL = '/api/tpv-sync'
  const AUTH_URL = '/api/tpv-auth'
  const TPV_KEY = 'tpv'
  // Respaldo lento: el tiempo real va por Supabase Broadcast (0 Vercel).
  // Respaldo lento (Realtime lleva el vivo). Menos carga si cae a /api/tpv-sync.
  const POLL_MS = 25000
  /** Con Realtime SUBSCRIBED: poll de respaldo más lento (ahorro SB). */
  const POLL_HEALTHY_MS = 75000
  const POLL_HIDDEN_MS = 90000
  const POLL_HIDDEN_HEALTHY_MS = 180000
  const PUSH_DEBOUNCE_MS = 200
  const SB_URL = 'https://fpnjtgoxljqmwuukyrrm.supabase.co'
  const SB_ANON = 'sb_publishable_A_zxEJjB3NN_hh8Qdu7ccQ_qhcWGoz0'
  const SYNC_CHANNEL = 'casa-torino-tpv-live'
  const CLIENT_ID =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : 'c-' + Date.now() + '-' + Math.random().toString(16).slice(2)

  let lastLocalWrite = 0
  let lastLocalClearAt = 0
  let lastRemoteUpdatedAt = 0
  let lastRemoteQty = 0
  let polling = false
  let pushTimer = null
  let pending = null
  let timer = null
  let onRemote = null
  let onAuthLost = null
  let getLocalSnapshot = null
  let ready = false
  let visibilityBound = false
  let sbClient = null
  let sbChannel = null
  let realtimeStarted = false
  let realtimeOk = false

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms))
  }

  function opsDayId(now = new Date()) {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Madrid',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
    const parts = Object.fromEntries(
      fmt
        .formatToParts(now)
        .filter((p) => p.type !== 'literal')
        .map((p) => [p.type, p.value]),
    )
    let y = Number(parts.year)
    let m = Number(parts.month)
    let d = Number(parts.day)
    const hour = Number(parts.hour)
    if (hour < 8) {
      const dt = new Date(Date.UTC(y, m - 1, d))
      dt.setUTCDate(dt.getUTCDate() - 1)
      y = dt.getUTCFullYear()
      m = dt.getUTCMonth() + 1
      d = dt.getUTCDate()
    }
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }

  function cartQty(table) {
    let n = 0
    const cart = table && table.cart
    if (!cart || typeof cart !== 'object' || Array.isArray(cart)) return 0
    for (const line of Object.values(cart)) n += Math.max(0, Number(line?.qty) || 0)
    return n
  }

  function tablesQty(tables) {
    let n = 0
    if (!tables || typeof tables !== 'object') return 0
    for (const t of Object.values(tables)) n += cartQty(t)
    return n
  }

  function touch(opts = {}) {
    lastLocalWrite = Date.now()
    if (opts.clear) lastLocalClearAt = lastLocalWrite
  }

  async function ensureSb() {
    if (sbClient) return sbClient
    if (!window.supabase?.createClient) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script')
        s.src =
          'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js'
        s.async = true
        s.onload = resolve
        s.onerror = () => reject(new Error('supabase-js'))
        document.head.appendChild(s)
      })
    }
    if (window.__casaTorinoSbClient) {
      sbClient = window.__casaTorinoSbClient
      return sbClient
    }
    sbClient = window.supabase.createClient(SB_URL, SB_ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 8 } },
    })
    window.__casaTorinoSbClient = sbClient
    return sbClient
  }

  async function notifyPeers(reason) {
    try {
      const c = await ensureSb()
      if (!sbChannel) return
      await sbChannel.send({
        type: 'broadcast',
        event: 'tpv-updated',
        payload: { at: Date.now(), clientId: CLIENT_ID, reason: reason || '' },
      })
    } catch (err) {
      console.warn('[tpvSync] notify', err)
    }
  }

  async function startRealtime() {
    if (realtimeStarted) return
    realtimeStarted = true
    try {
      const c = await ensureSb()
      sbChannel = c.channel(SYNC_CHANNEL, {
        config: { broadcast: { self: false } },
      })
      sbChannel.on('broadcast', { event: 'tpv-updated' }, (msg) => {
        const from = msg?.payload?.clientId
        if (from && from === CLIENT_ID) return
        // Otro dispositivo cambió mesas → pull YA
        tick(true).catch((err) => console.warn('[tpvSync] live tick', err))
      })
      await new Promise((resolve) => {
        sbChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            realtimeOk = true
            schedule()
            resolve(status)
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            realtimeOk = false
            schedule()
            resolve(status)
          } else if (status === 'CLOSED') {
            realtimeOk = false
            schedule()
          }
        })
      })
    } catch (err) {
      realtimeOk = false
      console.warn('[tpvSync] realtime', err)
    }
  }

  /**
   * Merge por mesa. Si el día cambió (purge 08:00), gana el remoto aunque esté vacío.
   * Borrados usan tombstones (removed[key]=ts) para que NO resuciten.
   * Si remoto {} sin claves y mismo día, no pisa local (anti-wipe refresh).
   */
  function tableAt(t) {
    return Math.max(0, Number(t && t.updatedAt) || 0)
  }

  function normCart(cart) {
    return cart && typeof cart === 'object' && !Array.isArray(cart) ? cart : {}
  }

  function normRemoved(removed) {
    return removed && typeof removed === 'object' && !Array.isArray(removed)
      ? removed
      : {}
  }

  /**
   * Presencia por línea (no usar updatedAt de la mesa: resucita borrados).
   */
  function linePresentTs(line, _tableAtMs) {
    if (!line || typeof line !== 'object') return 0
    return Math.max(
      0,
      Number(line.updatedAt) || 0,
      Number(line.addedAt) || 0,
    )
  }

  function pruneRemoved(removed, now = Date.now()) {
    const out = {}
    const maxAge = 36 * 60 * 60 * 1000
    for (const [k, ts] of Object.entries(normRemoved(removed))) {
      const n = Number(ts) || 0
      if (n > 0 && now - n < maxAge) out[k] = n
    }
    return out
  }

  /**
   * LWW en campos visibles, sentQty = max (capado a qty).
   * Evita reenviar a cocina platos ya enviados tras sync entre móviles.
   */
  function mergeCartLine(lineA, lineB, presentA, presentB) {
    const newer = presentA >= presentB ? lineA : lineB
    const qty = Math.max(0, Number(newer.qty) || 0)
    if (qty <= 0) return null
    const sentA = Math.max(0, Number(lineA && lineA.sentQty) || 0)
    const sentB = Math.max(0, Number(lineB && lineB.sentQty) || 0)
    const sentQty = Math.min(qty, Math.max(sentA, sentB))
    const out = { ...newer, qty, sentQty }
    if (
      (lineA && lineA.categoryType === 'comida') ||
      (lineB && lineB.categoryType === 'comida')
    ) {
      out.categoryType = 'comida'
    }
    return out
  }

  /**
   * LWW por línea + tombstones. Un borrado reciente gana; un add concurrente
   * en otra línea no se pierde. sentQty se conserva (max) entre dispositivos.
   */
  function mergeCarts(cartA, cartB, removedA, removedB, atA, atB) {
    const a = normCart(cartA)
    const b = normCart(cartB)
    const remA = normRemoved(removedA)
    const remB = normRemoved(removedB)
    const keys = new Set([
      ...Object.keys(a),
      ...Object.keys(b),
      ...Object.keys(remA),
      ...Object.keys(remB),
    ])
    const out = {}
    const removed = {}

    for (const key of keys) {
      const lineA = a[key]
      const lineB = b[key]
      const hasA =
        lineA &&
        typeof lineA === 'object' &&
        Math.max(0, Number(lineA.qty) || 0) > 0
      const hasB =
        lineB &&
        typeof lineB === 'object' &&
        Math.max(0, Number(lineB.qty) || 0) > 0
      const presentA = hasA ? linePresentTs(lineA, atA) : 0
      const presentB = hasB ? linePresentTs(lineB, atB) : 0
      const remTs = Math.max(0, Number(remA[key]) || 0, Number(remB[key]) || 0)

      if (remTs > 0 && remTs >= presentA && remTs >= presentB) {
        removed[key] = remTs
        continue
      }

      if (hasA && hasB) {
        const win = mergeCartLine(lineA, lineB, presentA, presentB)
        if (win) out[key] = win
      } else if (hasA || hasB) {
        const win = hasA ? lineA : lineB
        if (win && Math.max(0, Number(win.qty) || 0) > 0) {
          const qty = Math.max(0, Number(win.qty) || 0)
          const sentQty = Math.min(qty, Math.max(0, Number(win.sentQty) || 0))
          out[key] = { ...win, qty, sentQty }
        }
      } else if (remTs > 0) {
        removed[key] = remTs
      }
    }

    return { cart: out, removed: pruneRemoved(removed) }
  }

  function mergeHist(newerHist, olderHist) {
    const out = []
    const seen = new Set()
    for (const h of [
      ...(Array.isArray(newerHist) ? newerHist : []),
      ...(Array.isArray(olderHist) ? olderHist : []),
    ]) {
      const k = String(h || '')
      if (!k || seen.has(k)) continue
      seen.add(k)
      out.push(k)
    }
    return out.slice(-80)
  }

  function isClearedEmpty(t) {
    return Boolean(t && t.cleared) && cartQty(t) === 0
  }

  function tableHasLinesNewerThan(t, clearAt) {
    const cut = Math.max(0, Number(clearAt) || 0)
    for (const line of Object.values(normCart(t && t.cart))) {
      if (linePresentTs(line, 0) > cut) return true
    }
    return false
  }

  function applyClearedEmpty(clearSide, other) {
    const rem = {
      ...normRemoved(other && other.removed),
      ...normRemoved(clearSide && clearSide.removed),
    }
    const stamp = Math.max(tableAt(clearSide), Date.now())
    for (const key of Object.keys(normCart(other && other.cart))) {
      if (!rem[key] || Number(rem[key]) < stamp) rem[key] = stamp
    }
    for (const key of Object.keys(normCart(clearSide && clearSide.cart))) {
      if (!rem[key] || Number(rem[key]) < stamp) rem[key] = stamp
    }
    return {
      cart: {},
      removed: pruneRemoved(rem),
      hist: Array.isArray(clearSide && clearSide.hist) ? clearSide.hist : [],
      notes: '',
      paid: '',
      waiterId: null,
      waiterName: null,
      cleared: true,
      updatedAt: Math.max(tableAt(clearSide), tableAt(other), stamp),
    }
  }

  function mergeBusyTables(a, b, preferA) {
    const aAt = tableAt(a)
    const bAt = tableAt(b)
    // Cobro/vaciar remoto gana aunque el local tenga updatedAt inflado (poll).
    const aClear = isClearedEmpty(a)
    const bClear = isClearedEmpty(b)
    if (aClear || bClear) {
      let clearSide
      if (aClear && bClear) clearSide = aAt >= bAt ? a : b
      else clearSide = aClear ? a : b
      const other = clearSide === a ? b : a
      const clearAt = tableAt(clearSide)
      if (!(cartQty(other) > 0 && tableHasLinesNewerThan(other, clearAt))) {
        return applyClearedEmpty(clearSide, other)
      }
    }
    let newer = a
    let older = b
    if (aAt !== bAt) {
      newer = aAt > bAt ? a : b
      older = aAt > bAt ? b : a
    } else if (!preferA) {
      newer = b
      older = a
    }

    const merged = mergeCarts(a.cart, b.cart, a.removed, b.removed, aAt, bAt)
    return {
      cart: merged.cart,
      removed: merged.removed,
      hist: mergeHist(newer.hist, older.hist),
      notes: String(newer.notes || older.notes || ''),
      paid: String(newer.paid || older.paid || ''),
      waiterId: newer.waiterId || older.waiterId || null,
      waiterName: newer.waiterName || older.waiterName || null,
      cleared: false,
      updatedAt: Math.max(aAt, bAt),
    }
  }

  function mergeTables(localTables, remoteTables, opts = {}) {
    const local = localTables && typeof localTables === 'object' ? localTables : {}
    const remote = remoteTables && typeof remoteTables === 'object' ? remoteTables : {}
    const rKeys = Object.keys(remote)
    const lTotal = tablesQty(local)
    const remoteOpsDay = opts.remoteOpsDay ? String(opts.remoteOpsDay) : ''
    const localOpsDay = opts.localOpsDay ? String(opts.localOpsDay) : ''
    const today = opsDayId()
    const localStale = Boolean(localOpsDay && localOpsDay !== today)
    const dayChanged =
      localStale ||
      (remoteOpsDay && localOpsDay && remoteOpsDay !== localOpsDay) ||
      (remoteOpsDay && remoteOpsDay === today && localOpsDay && localOpsDay !== today)

    // Cambio de día operativo / purge 08:00: NUNCA resucitar mesas locales de ayer
    if (dayChanged) {
      return {
        tables: remoteOpsDay === today || !rKeys.length ? remote : {},
        keptLocal: false,
        dayRollover: true,
      }
    }

    // Remoto vacío del día actual (tras purge) → descartar local lleno
    if (rKeys.length === 0 && lTotal > 0) {
      if (remoteOpsDay && remoteOpsDay === today) {
        return { tables: {}, keptLocal: false, dayRollover: true }
      }
      return { tables: local, keptLocal: true }
    }

    const keys = new Set([...Object.keys(local), ...rKeys])
    const out = {}
    let keptLocal = false
    for (const k of keys) {
      const L = local[k]
      const R = remote[k]
      const hasR = Object.prototype.hasOwnProperty.call(remote, k)
      const hasL = Object.prototype.hasOwnProperty.call(local, k)
      const lq = cartQty(L)
      const rq = cartQty(R)
      const lAt = tableAt(L)
      const rAt = tableAt(R)

      if (hasR && hasL) {
        // Cobro/vaciar cleared: siempre pasar por mergeBusy (no pierda por bump local)
        if (isClearedEmpty(L) || isClearedEmpty(R)) {
          const preferLocal =
            lAt > rAt || (lAt === rAt && opts.preferLocalClear)
          out[k] = mergeBusyTables(L, R, preferLocal)
          if (isClearedEmpty(out[k]) && isClearedEmpty(L) && !isClearedEmpty(R)) {
            keptLocal = true
          }
          continue
        }
        // Mesa vaciada localmente: no dejar que un remoto viejo la rellene
        if (lq === 0 && rq > 0) {
          if (lAt >= rAt || opts.preferLocalClear) {
            out[k] = L
            keptLocal = true
          } else {
            out[k] = R
          }
          continue
        }
        // Remoto vació la mesa (cobro en otro dispositivo)
        if (rq === 0 && lq > 0) {
          // cleared remoto gana aunque el snapshot local tenga updatedAt más nuevo
          if (Boolean(R && R.cleared) || rAt >= lAt) {
            out[k] = R
          } else {
            out[k] = L
            keptLocal = true
          }
          continue
        }
        // Ambos con productos: LWW por línea + tombstones (borrado no resucita)
        if (lq > 0 && rq > 0) {
          const preferLocal = lAt > rAt || (lAt === rAt && opts.preferLocalClear)
          out[k] = mergeBusyTables(L, R, preferLocal)
          // Re-push solo si local aporta líneas VIVAS que el remoto no tiene
          // (no por haber “resucitado” algo borrado)
          const remoteKeys = new Set(Object.keys(normCart(R.cart)))
          for (const ck of Object.keys(normCart(out[k].cart))) {
            if (!remoteKeys.has(ck)) {
              keptLocal = true
              break
            }
          }
          continue
        }
        // Ambos vacíos — preferir cleared para desasignar camarera en todos
        if (Boolean(R && R.cleared) && !Boolean(L && L.cleared)) {
          out[k] = R
        } else if (Boolean(L && L.cleared) && !Boolean(R && R.cleared)) {
          out[k] = L
          keptLocal = true
        } else if (rAt !== lAt) {
          if (rAt > lAt) out[k] = R
          else {
            out[k] = L
            keptLocal = true
          }
        } else {
          out[k] = R
        }
      } else if (hasR) {
        out[k] = R
      } else if (hasL) {
        out[k] = L
        if (lq > 0) keptLocal = true
      }
    }
    return { tables: out, keptLocal }
  }

  function emptyTpvState() {
    return {
      kind: 'casa-torino-tpv',
      tables: {},
      mesa: '',
      opsDay: opsDayId(),
      updatedAt: 0,
      clientId: null,
    }
  }

  function applyTpvDayRollover(state) {
    const day = opsDayId()
    const base =
      state && typeof state === 'object' ? state : emptyTpvState()
    const opsDay = base.opsDay || null
    if (opsDay === day) {
      return { state: { ...base, opsDay: day }, changed: false, day }
    }
    if (!opsDay) {
      return {
        state: { ...base, kind: base.kind || 'casa-torino-tpv', opsDay: day },
        changed: true,
        day,
      }
    }
    return {
      state: {
        kind: 'casa-torino-tpv',
        tables: {},
        mesa: '',
        opsDay: day,
        updatedAt: Date.now(),
        clientId: null,
      },
      changed: true,
      day,
    }
  }

  async function refreshSession() {
    if (window.CasaTorinoTpvSessionHeartbeat?.refresh) {
      return window.CasaTorinoTpvSessionHeartbeat.refresh()
    }
    try {
      await fetch(AUTH_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh: true }),
      })
    } catch {}
  }

  function clientHeaders(extra) {
    if (typeof window.__casaTorinoTpvClientHeaders === 'function') {
      return window.__casaTorinoTpvClientHeaders(extra)
    }
    return Object.assign({ 'Cache-Control': 'no-store' }, extra || {})
  }

  function noteTpvForce(payload) {
    try {
      if (payload && payload.tpvForce && typeof window.__casaTorinoApplyTpvForce === 'function') {
        window.__casaTorinoTpvForceRequired = payload.tpvForce.required
        window.__casaTorinoApplyTpvForce(payload.tpvForce)
      }
    } catch (err) {
      console.warn('[tpvSync] force', err)
    }
  }

  async function handleForceStatus(r) {
    if (r.status !== 426) return null
    const data = await r.json().catch(() => ({}))
    noteTpvForce(data)
    const err = new Error('update_required')
    err.status = 426
    err.data = data
    throw err
  }

  /** Pull directo Supabase — 0 invocaciones Vercel */
  async function pullFromSupabase() {
    const c = await ensureSb()
    const { data, error } = await c
      .from('ops_kv')
      .select('value')
      .eq('key', TPV_KEY)
      .maybeSingle()
    if (error) throw error
    const raw =
      data?.value && typeof data.value === 'object'
        ? data.value
        : emptyTpvState()
    const { state, changed } = applyTpvDayRollover(raw)
    if (changed) {
      try {
        await c.from('ops_kv').upsert(
          {
            key: TPV_KEY,
            value: state,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' },
        )
      } catch (err) {
        console.warn('[tpvSync] rollover write', err)
      }
    }
    return state
  }

  /** Fallback legacy — solo si Supabase falla */
  async function pullFromApi() {
    const r = await fetch(API_URL, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: clientHeaders(),
    })
    if (r.status === 426) await handleForceStatus(r)
    if (!r.ok) throw new Error('sync GET ' + r.status)
    const data = await r.json()
    noteTpvForce(data)
    return data
  }

  async function pull() {
    try {
      return await pullFromSupabase()
    } catch (err) {
      console.warn('[tpvSync] pull SB → API', err)
      return pullFromApi()
    }
  }

  function shouldBlockEmptyPush(tables) {
    const qty = tablesQty(tables)
    const keys = tables && typeof tables === 'object' ? Object.keys(tables).length : 0
    if (qty > 0) return false
    if (lastRemoteQty > 0 && keys === 0) return true
    return false
  }

  async function pushViaSupabase(tables, mesa, updatedAt) {
    const c = await ensureSb()
    let lastErr = null
    for (let attempt = 1; attempt <= 5; attempt++) {
      const { data, error } = await c
        .from('ops_kv')
        .select('value, updated_at')
        .eq('key', TPV_KEY)
        .maybeSingle()
      if (error) throw error

      const raw =
        data?.value && typeof data.value === 'object'
          ? data.value
          : emptyTpvState()
      const rowAt = data?.updated_at || null
      const { state: rolled } = applyTpvDayRollover(raw)
      const serverDay = rolled.opsDay || opsDayId()
      const incomingDay = opsDayId()
      const incomingTables = tables && typeof tables === 'object' ? tables : {}

      // Cliente de ayer no puede repoblar tras purge
      if (incomingDay && incomingDay !== serverDay) {
        return { ...rolled, opsDay: serverDay }
      }
      if (
        tablesQty(rolled.tables) === 0 &&
        tablesQty(incomingTables) > 0 &&
        rolled.opsDay === serverDay &&
        serverDay === incomingDay
      ) {
        // Tras purge del día: servidor vacío — solo aceptar si incoming es del mismo día
        // y el remoto no está vacío por race; si server qty=0 tras purge, OK aceptar
        // mesas nuevas del día. Bloquear solo si localOpsDay estaba stale (ya arriba).
      }

      const serverAt = Number(rolled.updatedAt || 0)
      const preferIncoming = !(serverAt > updatedAt)
      const incomingKeys = Object.keys(incomingTables)
      if (incomingKeys.length === 0 && tablesQty(rolled.tables) > 0) {
        return { ...rolled, opsDay: serverDay }
      }
      const merged = mergeTables(rolled.tables || {}, incomingTables, {
        preferLocalClear: false,
        remoteOpsDay: serverDay,
        localOpsDay: incomingDay,
      })
      if (merged.dayRollover && tablesQty(merged.tables) === 0) {
        return { ...rolled, tables: {}, opsDay: serverDay }
      }

      const next = {
        kind: 'casa-torino-tpv',
        tables: merged.tables,
        mesa: typeof mesa === 'string' && mesa ? mesa : rolled.mesa || '',
        opsDay: serverDay,
        updatedAt: Date.now(),
        clientId: preferIncoming ? CLIENT_ID : rolled.clientId || CLIENT_ID,
      }

      if (!rowAt) {
        const { error: upErr } = await c.from('ops_kv').upsert(
          {
            key: TPV_KEY,
            value: next,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' },
        )
        if (upErr) throw upErr
        return next
      }

      // CAS: solo escribe si nadie más cambió updated_at
      const { data: patched, error: patchErr } = await c
        .from('ops_kv')
        .update({
          value: next,
          updated_at: new Date().toISOString(),
        })
        .eq('key', TPV_KEY)
        .eq('updated_at', rowAt)
        .select('key')
      if (patchErr) throw patchErr
      if (Array.isArray(patched) && patched.length > 0) return next
      lastErr = new Error('tpv CAS conflict')
      await sleep(40 * attempt * attempt)
    }
    throw lastErr || new Error('tpv push CAS failed')
  }

  async function pushViaApi(body, opts = {}) {
    const r = await fetch(API_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: clientHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      keepalive: !!opts.keepalive,
    })
    if (r.status === 426) await handleForceStatus(r)
    if (r.status === 401) {
      if (typeof onAuthLost === 'function') onAuthLost()
      const err = new Error('Sesión caducada — vuelve a poner el PIN')
      err.status = 401
      throw err
    }
    if (!r.ok) throw new Error('sync POST ' + r.status)
    const saved = await r.json().catch(() => body)
    noteTpvForce(saved)
    return saved
  }

  async function pushNow(tables, mesa, opts = {}) {
    if (!ready && !opts.force) {
      pending = { tables, mesa }
      touch()
      return null
    }
    if (shouldBlockEmptyPush(tables) && !opts.allowEmpty) {
      console.warn('[tpvSync] push bloqueado: no vaciar servidor con {}')
      return null
    }
    const updatedAt = Date.now()
    lastLocalWrite = updatedAt
    const body = {
      kind: 'casa-torino-tpv',
      tables: tables || {},
      mesa: mesa || '',
      opsDay: opsDayId(),
      updatedAt,
      clientId: CLIENT_ID,
    }
    let lastErr = null
    for (let i = 1; i <= 3; i++) {
      try {
        let saved
        try {
          saved = await pushViaSupabase(tables, mesa, updatedAt)
        } catch (sbErr) {
          console.warn('[tpvSync] push SB → API', sbErr)
          saved = await pushViaApi(body, opts)
        }
        lastRemoteUpdatedAt = Number(saved.updatedAt || updatedAt)
        lastRemoteQty = tablesQty(saved.tables || tables)
        notifyPeers('push').catch(() => {})
        return saved
      } catch (err) {
        lastErr = err
        if (err.status === 401 || err.status === 426) throw err
        await sleep(250 * i * i)
      }
    }
    throw lastErr || new Error('sync POST failed')
  }

  function push(tables, mesa) {
    pending = { tables, mesa }
    touch() // inmediato: un poll viejo no puede pisar un vaciado
    if (!ready) return
    if (pushTimer) clearTimeout(pushTimer)
    pushTimer = setTimeout(async () => {
      const job = pending
      pending = null
      pushTimer = null
      if (!job) return
      try {
        await pushNow(job.tables, job.mesa)
      } catch (err) {
        console.warn('[tpvSync] push', err)
      }
    }, PUSH_DEBOUNCE_MS)
  }

  async function flush() {
    if (pushTimer) {
      clearTimeout(pushTimer)
      pushTimer = null
    }
    const job = pending
    pending = null
    if (!job) return null
    if (!ready) return null
    try {
      return await pushNow(job.tables, job.mesa, { keepalive: true })
    } catch (err) {
      console.warn('[tpvSync] flush', err)
      return null
    }
  }

  function applyRemotePayload(remote, opts = {}) {
    const remoteAt = Number(remote?.updatedAt || 0)
    const fromOther =
      remote && remote.clientId && remote.clientId !== CLIENT_ID

    // CRÍTICO: si viene de OTRO dispositivo, SIEMPRE mergear.
    // Antes se descartaba si lastLocalWrite era reciente → Windows no veía el móvil.
    if (!fromOther && remoteAt && remoteAt <= lastLocalWrite && !opts.force) {
      if (remoteAt > lastRemoteUpdatedAt) lastRemoteUpdatedAt = remoteAt
      return
    }

    const localSnap =
      typeof getLocalSnapshot === 'function'
        ? getLocalSnapshot()
        : { tables: {}, mesa: '', opsDay: '' }
    const merged = mergeTables(localSnap.tables || {}, remote.tables || {}, {
      remoteOpsDay: remote?.opsDay,
      localOpsDay: localSnap.opsDay || '',
      // Solo proteger vaciados locales recientes (cobro), no cualquier touch
      preferLocalClear: Date.now() - lastLocalClearAt < 5000,
    })
    if (remoteAt > lastRemoteUpdatedAt) lastRemoteUpdatedAt = remoteAt
    lastRemoteQty = tablesQty(remote.tables || {})

    if (typeof onRemote === 'function') {
      onRemote({
        tables: merged.tables,
        mesa: merged.dayRollover ? '' : remote.mesa || localSnap.mesa || '',
        updatedAt: remoteAt,
        keptLocal: merged.keptLocal,
        opsDay: remote?.opsDay || opsDayId(),
        fromOther: Boolean(fromOther),
        dayRollover: Boolean(merged.dayRollover),
      })
    }

    // Tras rollover/purge: no empujar mesas locales de ayer
    if (merged.keptLocal && !merged.dayRollover) {
      const m = localSnap.mesa || remote.mesa || ''
      push(merged.tables, m)
    }
  }

  async function tick(force) {
    if (polling || !ready) return
    polling = true
    try {
      const remote = await pull()
      const remoteAt = Number(remote?.updatedAt || 0)
      if (!remoteAt) return

      const fromSelf = remote.clientId === CLIENT_ID
      if (fromSelf) {
        if (remoteAt > lastRemoteUpdatedAt) lastRemoteUpdatedAt = remoteAt
        lastRemoteQty = tablesQty(remote.tables || {})
        return
      }

      // Otro dispositivo: aplicar si es más nuevo O si forzamos (broadcast live)
      if (force || remoteAt > lastRemoteUpdatedAt) {
        applyRemotePayload(remote, { force: Boolean(force) })
      }
    } catch (err) {
      console.warn('[tpvSync]', err)
    } finally {
      polling = false
    }
  }

  async function hydrate(localTables, localMesa, localOpsDay) {
    try {
      const remote = await pull()
      const remoteAt = Number(remote?.updatedAt || 0)
      if (remoteAt) lastRemoteUpdatedAt = remoteAt
      lastRemoteQty = tablesQty(remote?.tables || {})
      const merged = mergeTables(localTables || {}, remote?.tables || {}, {
        remoteOpsDay: remote?.opsDay,
        localOpsDay: localOpsDay || '',
      })
      ready = true
      if (merged.dayRollover) {
        return {
          tables: merged.tables,
          mesa: remote?.mesa || '',
          opsDay: remote?.opsDay || opsDayId(),
          updatedAt: remoteAt,
          keptLocal: false,
          dayRollover: true,
        }
      }
      if (merged.keptLocal || tablesQty(merged.tables) > tablesQty(remote?.tables || {})) {
        touch()
        try {
          await pushNow(merged.tables, localMesa || remote?.mesa || '', { force: true })
        } catch (err) {
          console.warn('[tpvSync] hydrate push', err)
        }
      } else if (pending) {
        const job = pending
        pending = null
        try {
          await pushNow(job.tables, job.mesa, { force: true })
        } catch (err) {
          console.warn('[tpvSync] hydrate pending', err)
        }
      }
      return {
        tables: merged.tables,
        mesa: localMesa || remote?.mesa || '',
        opsDay: remote?.opsDay || opsDayId(),
        updatedAt: remoteAt,
        keptLocal: merged.keptLocal,
      }
    } catch (err) {
      console.warn('[tpvSync] hydrate', err)
      ready = true
      return {
        tables: localTables || {},
        mesa: localMesa || '',
        opsDay: localOpsDay || opsDayId(),
        updatedAt: 0,
        keptLocal: true,
      }
    }
  }

  function pollDelay() {
    const hidden = typeof document !== 'undefined' && document.hidden
    if (realtimeOk) {
      return hidden ? POLL_HIDDEN_HEALTHY_MS : POLL_HEALTHY_MS
    }
    return hidden ? POLL_HIDDEN_MS : POLL_MS
  }

  function schedule() {
    if (timer) clearInterval(timer)
    timer = setInterval(() => tick(), pollDelay())
  }

  function start(handler, authLostHandler, options = {}) {
    onRemote = handler
    onAuthLost = authLostHandler || null
    getLocalSnapshot =
      typeof options.getLocalSnapshot === 'function' ? options.getLocalSnapshot : null
    schedule()
    startRealtime().catch(() => {})
    window.CasaTorinoTpvSessionHeartbeat?.start?.()
    if (!options.skipInitialTick) tick()
    if (!visibilityBound && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          try {
            flush()
          } catch {}
        }
        schedule()
        if (!document.hidden) tick(true)
      })
      visibilityBound = true
    }
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
    if (pushTimer) clearTimeout(pushTimer)
    pushTimer = null
    window.CasaTorinoTpvSessionHeartbeat?.stop?.()
  }

  window.addEventListener('pagehide', () => {
    try {
      flush()
    } catch {}
  })

  window.CasaTorinoTpvSync = {
    pull,
    push,
    pushNow,
    flush,
    touch,
    hydrate,
    mergeTables,
    mergeCarts,
    tablesQty,
    cartQty,
    opsDayId,
    start,
    stop,
    tick,
    refreshSession,
    isReady: () => ready,
  }
})()
