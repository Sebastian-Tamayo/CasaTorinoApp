/**
 * Sube una foto a menu_images y la añade al inicio de carta.menusAnteriores (ops_kv).
 * Uso (desde web/ con .env de producción):
 *   node scripts/push-menus-anterior-photo.js assets/menus-anteriores/navidad-2026-feliz-hq.jpg
 */
const fs = require('fs')
const path = require('path')
const { updateJson, hasSupabase } = require('../api/_opsStore')

function cleanToken(raw) {
  let t = String(raw || '').trim()
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    t = t.slice(1, -1)
  }
  return t.trim()
}

const SUPABASE_URL = cleanToken(
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '',
).replace(/\/$/, '')
const SERVICE_ROLE_KEY = cleanToken(
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    '',
)
const BUCKET = 'menu_images'

function archiveMenuAnterior(carta, url) {
  const src = String(url || '').trim()
  if (!src || src.startsWith('data:')) return carta
  if (!Array.isArray(carta.menusAnteriores)) carta.menusAnteriores = []
  carta.menusAnteriores = carta.menusAnteriores.filter((u) => String(u) !== src)
  carta.menusAnteriores.unshift(src)
  if (carta.menusAnteriores.length > 30) {
    carta.menusAnteriores = carta.menusAnteriores.slice(0, 30)
  }
  carta.menusAnterioresMode = 'tpv-only'
  carta.updatedAt = Date.now()
  return carta
}

async function storageUpload(objectPath, buffer, contentType) {
  const url = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${objectPath}`
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
    body: buffer,
  })
  const text = await r.text()
  if (!r.ok) {
    throw new Error(text || `storage ${r.status}`)
  }
}

async function main() {
  const rel = String(process.argv[2] || '').trim()
  if (!rel) {
    console.error(
      'Uso: node scripts/push-menus-anterior-photo.js <ruta-jpg-relativa-a-web/>',
    )
    process.exit(1)
  }
  const file = path.resolve(__dirname, '..', rel)
  if (!fs.existsSync(file)) {
    console.error('No existe:', file)
    process.exit(1)
  }
  if (!hasSupabase() || !SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error('Falta Supabase (URL + SERVICE_ROLE) en .env')
    process.exit(1)
  }
  const buf = fs.readFileSync(file)
  const base = path.basename(file, path.extname(file)).replace(/[^a-z0-9_-]+/gi, '-')
  const objectPath = `menu-historico-${base}/${Date.now()}.jpg`
  await storageUpload(objectPath, buf, 'image/jpeg')
  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${objectPath}`

  await updateJson(
    'carta',
    () => {
      throw new Error('No hay carta en ops_kv')
    },
    (carta) => archiveMenuAnterior(carta, publicUrl),
  )
  console.log('OK menusAnteriores +', publicUrl)
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})