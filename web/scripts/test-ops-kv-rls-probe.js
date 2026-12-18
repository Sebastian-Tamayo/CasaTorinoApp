#!/usr/bin/env node
/**
 * Probe RLS ops_kv desde la publishable key (pública en cliente).
 * Uso:
 *   node web/scripts/test-ops-kv-rls-probe.js
 *   OPS_PROBE_URL=https://fpnjtgoxljqmwuukyrrm.supabase.co node web/scripts/test-ops-kv-rls-probe.js
 *
 * Tras SQL 012:
 *   · tpv / kitchen → legibles
 *   · jornada / carta / tpv_users / cierres → vacíos o error RLS
 *   · reservas / encargos → legibles (SELECT-only)
 */
'use strict'

const SB_URL = (
  process.env.OPS_PROBE_URL ||
  process.env.SUPABASE_URL ||
  'https://fpnjtgoxljqmwuukyrrm.supabase.co'
).replace(/\/$/, '')

/** Misma publishable que tpvSync / kitchenSync (diseño público Supabase). */
const SB_ANON =
  process.env.OPS_PROBE_ANON ||
  'sb_publishable_A_zxEJjB3NN_hh8Qdu7ccQ_qhcWGoz0'

const CLIENT_RW = ['tpv', 'kitchen', 'floor_plan', 'tpvReservaAlerts', 'tpv_audit']
const CLIENT_RO = ['reservas', 'encargos']
const SERVER_ONLY = ['jornada', 'carta', 'tpv_users', 'cierres']

async function fetchKey(key) {
  const url =
    `${SB_URL}/rest/v1/ops_kv?key=eq.${encodeURIComponent(key)}` +
    `&select=key,updated_at`
  const r = await fetch(url, {
    headers: {
      apikey: SB_ANON,
      Authorization: `Bearer ${SB_ANON}`,
      Accept: 'application/json',
    },
  })
  const text = await r.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: r.status, data, ok: r.ok }
}

function visible(row) {
  return row.ok && Array.isArray(row.data) && row.data.length > 0
}

async function main() {
  const results = {}
  for (const key of [...CLIENT_RW, ...CLIENT_RO, ...SERVER_ONLY]) {
    results[key] = await fetchKey(key)
  }

  const clientOk = CLIENT_RW.every((k) => results[k].ok)
  const leaked = SERVER_ONLY.filter((k) => visible(results[k]))
  const scoped =
    clientOk &&
    leaked.length === 0 &&
    results.reservas.ok &&
    results.encargos.ok

  const report = {
    ok: true,
    url: SB_URL,
    scopedLikely: scoped,
    clientRwOk: clientOk,
    reservasSelectOk: results.reservas.ok,
    encargosSelectOk: results.encargos.ok,
    serverKeysLeakedToAnon: leaked,
    hint:
      leaked.length === 0 && clientOk && results.encargos.ok
        ? 'RLS 012+014 parece aplicado (anon ve reservas/encargos; no ve jornada/carta/users/cierres).'
        : leaked.length
          ? 'RLS aún permisivo: anon ve claves de servidor. Ejecutar 012 tras keyRole=service_role.'
          : !results.encargos.ok
            ? 'Falta SELECT encargos: aplicar 014 (workflow Supabase migrate) o SQL Editor.'
            : 'No se pudo leer claves cliente; revisar URL/key.',
    results: Object.fromEntries(
      Object.entries(results).map(([k, v]) => [
        k,
        {
          status: v.status,
          rows: Array.isArray(v.data) ? v.data.length : 0,
          visible: visible(v),
        },
      ]),
    ),
  }

  console.log(JSON.stringify(report, null, 2))
  if (!clientOk) process.exit(2)
  // No fallar si aún no está scoped: es diagnóstico pre/post
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
