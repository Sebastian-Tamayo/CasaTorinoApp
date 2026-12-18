#!/usr/bin/env node
/**
 * Aplica SQL de web/supabase/ (o ruta pasada) vía conexión Postgres.
 *
 * Uso:
 *   SUPABASE_DB_URL='postgresql://…' node web/scripts/apply-supabase-sql.mjs
 *   SUPABASE_DB_URL=… node web/scripts/apply-supabase-sql.mjs 014_ops_kv_encargos_read.sql
 *
 * Registra aplicaciones en public.schema_migrations_casatorino (idempotente).
 * Requiere: psql en PATH, o npm package `postgres` (npx).
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SQL_DIR = path.resolve(__dirname, '../supabase')

const dbUrl = String(
  process.env.SUPABASE_DB_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    '',
).trim()

if (!dbUrl) {
  console.error(
    'Falta SUPABASE_DB_URL (o DATABASE_URL / POSTGRES_URL).\n' +
      'Supabase → Project Settings → Database → Connection string (URI, mode Session).',
  )
  process.exit(1)
}

const onlyArg = process.argv[2] ? String(process.argv[2]).trim() : ''
const force = process.env.FORCE_SQL === '1' || process.argv.includes('--force')

function listSqlFiles() {
  if (onlyArg) {
    const name = onlyArg.endsWith('.sql') ? onlyArg : `${onlyArg}.sql`
    const full = path.isAbsolute(name) ? name : path.join(SQL_DIR, path.basename(name))
    if (!fs.existsSync(full)) {
      throw new Error(`No existe ${full}`)
    }
    return [full]
  }
  return fs
    .readdirSync(SQL_DIR)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()
    .map((f) => path.join(SQL_DIR, f))
}

function runPsql(sqlText, label, { tuplesOnly = false } = {}) {
  const args = [dbUrl, '-v', 'ON_ERROR_STOP=1', '-X', '-q']
  if (tuplesOnly) args.push('-t', '-A')
  args.push('-c', sqlText)
  const psql = spawnSync('psql', args, {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  })
  if (psql.error && psql.error.code === 'ENOENT') {
    throw new Error('psql no está instalado (apt install postgresql-client)')
  }
  if (psql.status !== 0) {
    const err = (psql.stderr || psql.stdout || psql.error || '').toString()
    throw new Error(`psql falló en ${label}:\n${err}`)
  }
  return (psql.stdout || '').trim()
}

function ensureMigrationsTable() {
  runPsql(
    `
CREATE TABLE IF NOT EXISTS public.schema_migrations_casatorino (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
`,
    'schema_migrations_casatorino',
  )
}

function isApplied(id) {
  const out = runPsql(
    `SELECT 1 FROM public.schema_migrations_casatorino WHERE id = '${id.replace(/'/g, "''")}' LIMIT 1;`,
    `check ${id}`,
    { tuplesOnly: true },
  )
  return out === '1'
}

function markApplied(id) {
  runPsql(
    `INSERT INTO public.schema_migrations_casatorino (id) VALUES ('${id.replace(/'/g, "''")}')
     ON CONFLICT (id) DO NOTHING;`,
    `mark ${id}`,
  )
}

function applyFile(filePath) {
  const id = path.basename(filePath)
  if (!force && isApplied(id)) {
    console.log(`skip ${id} (ya aplicado)`)
    return { id, skipped: true }
  }
  const sql = fs.readFileSync(filePath, 'utf8')
  console.log(`apply ${id} …`)
  runPsql(sql, id)
  markApplied(id)
  console.log(`ok   ${id}`)
  return { id, skipped: false }
}

const files = listSqlFiles()
if (!files.length) {
  console.error('No hay archivos SQL numerados en web/supabase/')
  process.exit(1)
}

ensureMigrationsTable()
const results = []
for (const f of files) {
  // Por defecto solo aplica 014+ (anteriores ya se hicieron a mano en prod).
  // Con APPLY_ALL=1 aplica todo el directorio numerado.
  const base = path.basename(f)
  const num = Number(base.slice(0, 3))
  if (!onlyArg && process.env.APPLY_ALL !== '1' && Number.isFinite(num) && num < 14) {
    console.log(`skip ${base} (histórico; APPLY_ALL=1 para forzar)`)
    results.push({ id: base, skipped: true, reason: 'legacy' })
    continue
  }
  results.push(applyFile(f))
}

const applied = results.filter((r) => !r.skipped).map((r) => r.id)
console.log(
  JSON.stringify(
    {
      ok: true,
      applied,
      skipped: results.filter((r) => r.skipped).map((r) => r.id),
    },
    null,
    2,
  ),
)
