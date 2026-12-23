/**
 * Parchea precio de un producto en ops_kv `carta` (TPV + web vía API).
 * Uso: desde /workspace/web con .env de producción
 *   node scripts/patch-carta-item-price.js colombia-lechona 15
 */
const { updateJson, hasSupabase } = require('../api/_opsStore')

async function main() {
  const itemId = String(process.argv[2] || '').trim()
  const price = Number(process.argv[3])
  if (!itemId || !Number.isFinite(price) || price <= 0) {
    console.error('Uso: node scripts/patch-carta-item-price.js <itemId> <precio>')
    process.exit(1)
  }
  if (!hasSupabase()) {
    console.error('Falta configuración Supabase (SUPABASE_URL + SERVICE_ROLE).')
    process.exit(1)
  }
  let found = false
  await updateJson(
    'carta',
    () => {
      throw new Error('No hay carta en ops_kv')
    },
    (carta) => {
      const cats = Array.isArray(carta.categories) ? carta.categories : []
      for (const cat of cats) {
        const items = Array.isArray(cat.items) ? cat.items : []
        for (const it of items) {
          if (it && it.id === itemId) {
            it.price = price
            found = true
          }
        }
      }
      if (!found) throw new Error(`Producto no encontrado: ${itemId}`)
      carta.updatedAt = Date.now()
      return carta
    },
  )
  console.log(`OK carta.${itemId} → ${price} €`)
}

main().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})