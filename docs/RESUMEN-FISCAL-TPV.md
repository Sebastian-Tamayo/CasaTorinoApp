# Casa Torino — Resumen fiscal / TPV / ERP (para gestoría e IA)

**Fecha de referencia:** diciembre 2025  
**Negocio:** restaurante con TPV, varios dispositivos, cierre de jornada diario  
**Nota:** resumen técnico-operativo; no es asesoramiento legal.

---

## 1. Arquitectura (qué es qué)

| Componente | Deploy | Función |
|------------|--------|---------|
| **Web TPV** (`web/tpv.html`, APIs en `web/api/`) | Vercel `casa-torino-web` | Cobro, mesas, impresión ticket POS-58, jornada, facturas simplificadas |
| **ERP** (`erp/`) | Vercel `casa-torino-app` | Gestión interna: cierres históricos, top ventas, informes |
| **Reservas** (`reservas/`) | Vercel aparte | Reservas/encargos personal; no sustituye caja TPV |
| **Persistencia compartida** | Supabase **`ops_kv`** | JSON por clave; fuente de verdad operativa |

Tres apps Vercel, un mismo `ops_kv` para TPV, cocina, carta, jornada, cierres, etc.

---

## 2. Flujo de un cobro (tiempo real)

1. Camarera **cobra** en TPV → registro en **`ops_kv` → clave `jornada`**:
   - `status`: `open` | `ended` | `closed`
   - `sales[]`: cada elemento = un **cobro/ticket** con:
     - `id` interno (ej. `s-<timestamp>-<hex>`) — **no** es número de ticket visible
     - `at`, `mesa`, `total`, `base`/`iva`, `lines[]`, `payments[]`, camarera
2. **Ticket impreso** (58 mm): fecha, mesa, líneas, base, IVA 10 %, total, pago. **Sin número correlativo** en el cobro habitual.
3. Log opcional en **`tpv_audit`** (evento `cobro`); **no** suma a totales ni al ERP.

**Corrección:** Total día → **Borrar ticket** → `deleteSale` → el cobro sale de `jornada.sales[]`. Los borrados **no** van al cierre del día.

---

## 3. Cierre de jornada

Al **cerrar jornada** (`tpv-jornada`, `action: end`):

- Archivo en **`ops_kv` → clave `cierres`**:
  - `dayKey` (día operativo Madrid, corte ~08:00)
  - `startedAt`, `endedAt`, `totals` (tickets, total, por mesa/producto, efectivo/tarjeta)
  - **`sales[]` completo** (todos los cobros con líneas)
  - `salesPreview`: solo últimos 30 para UI; para fiscal usar **`sales[]`**

---

## 4. ERP

- Lee **`cierres`** y **`jornada`** vía API; **no inventa** cobros.
- Top ventas / mesas = agregados; **no** lista numerada ticket a ticket (aún).

---

## 5. Facturas simplificadas (serie aparte)

- `ops_kv`: `fiscal` + `facturas`
- TPV botón **Factura** → cliente con NIF → serie **`FS-<AÑO>-0001`** (correlativo anual en servidor)
- Impresión con **Nº**. **Distinto** del ticket normal al cobrar.

---

## 6. Qué hay / qué falta (gestoría)

| Necesidad | Estado | Dónde |
|-----------|--------|--------|
| Ventas cobradas por día | Sí | `jornada`, `cierres.sales` |
| Efectivo / tarjeta | Sí | `totals.byPayment` |
| Base / IVA en ticket | Sí | Impresión + `sale` |
| Facturas simplificadas numeradas | Sí | Serie FS |
| **Nº correlativo en cada ticket de caja** | **No** | Pendiente de implementar |
| Export libro para gestoría | Parcial | Cierres + FS; export tickets nº planificado |
| VeriFactu | No | Según gestoría y fechas |

---

## 7. Plan numeración (acordado, sin fecha prod)

1. **Día sin caja:** numerar histórico en `cierres` por orden `at` → **1…N**; fijar contador en N.
2. **Tras lanzamiento:** cada cobro nuevo → **N+1, N+2…** (servidor, impresión, Total día).
3. **Borrados** no entran. **Hasta lanzar:** no hay contador vivo.
4. Cobros erróneos: borrar **antes** de cerrar jornada.

---

## 8. Riesgo / «¿la app es peligrosa?»

- Hay **registro** y **cierre diario**; no es «sin datos».
- Hacienda no multa el programa; mira **declaraciones vs justificantes**.
- **Hueco principal:** ticket de caja sin correlativo (FS sí numerada).
- ERP = gestión interna; lo fiscal suele ser **cierres + facturas + declaraciones**.

---

## 9. Preguntas para la gestora

1. ¿Ticket al cobrar obligatorio con **nº de serie**? ¿Serie distinta de FS?
2. ¿Cómo anotar **tickets anulados** (borrados en TPV)?
3. ¿Qué **export mensual** piden?
4. ¿**VeriFactu**: fecha y obligación para este local?
5. ¿Basta cierre TPV + facturas FS?

---

## 10. Claves `ops_kv`

| Clave | Uso |
|-------|-----|
| `jornada` | Cobros en vivo + totales |
| `cierres` | Cierres diarios + `sales[]` |
| `facturas` | Serie FS + emitidas |
| `fiscal` | Datos emisor |
| `tpv` | Cuentas abiertas en mesa (no cobrado) |
| `tpv_audit` | Monitor; no contabilidad |

APIs: `web/api/tpv-jornada.js`, `web/api/_tpvFacturas.js`, ERP `api/cierres`, `api/jornada`.

---

## 11. Resumen en una frase

TPV guarda cobros, archiva el día en `cierres`, ERP lee eso; facturas FS numeradas. **Falta** correlativo 1…N en tickets de caja (migración + contador desde lanzamiento). **No** es app sin registros; es registro con **un formalismo pendiente** a implementar cuando decidáis.