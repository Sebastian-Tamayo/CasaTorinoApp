# Seguridad — Casa Torino OS

Modelo de seguridad operativo del monorepo en producción. Pensado para revisión por Tech Lead / CTO.  
**Ámbito:** autenticación de zona, aislamiento de datos, secretos, backups y riesgos conocidos.  
**No sustituye** un pentest formal ni una auditoría RGPD completa.

---

## 1. Principios

| Principio | Aplicación |
|-----------|------------|
| Defensa en profundidad | HTTPS Vercel + cabeceras + PIN de zona + RLS / service role |
| Mínimo privilegio en Git | Ningún secreto real en el repo; solo `.env.example` |
| Backend como frontera | Mutaciones sensibles vía API serverless (cookie / PIN), no desde el cliente anónimo “de confianza” |
| Separación de deploys | Tres proyectos Vercel con env vars distintas |
| Recuperación | Backup diario de código + docs de restauración |

---

## 2. Superficie y trust boundaries

```text
Internet
  │
  ├─ Web pública (HTML estático) ············ lectura carta / reserva POST
  │
  ├─ /interno.html · /tpv.html · /cocina.html  · PIN / sesión cookie
  │         │
  │         └─ APIs Vercel (web) ──► Supabase (ops_kv, time_logs, shift_notes, Storage)
  │
  ├─ reservas-casatorino ···················· PIN staff (app) + API reservas
  │
  └─ casa-torino-app (ERP) ·················· ERP_PIN + Supabase Auth (tablas financieras)
```

| Zona | Quién | Control de acceso |
|------|-------|-------------------|
| Web pública | Cualquiera | Sin auth; mutación limitada (POST reserva) |
| Hub interno / TPV / Cocina / Fichaje | Personal | PIN → cookie `HttpOnly` / cabeceras de sesión |
| Reservas staff | Personal | PIN en app + API mismo origen |
| ERP | Dueñas / oficina | `ERP_PIN` (env) + políticas RLS `authenticated` |

---

## 3. Gestión de secretos

### 3.1 Fuera de Git (obligatorio)

| Secreto | Dónde vive | Uso |
|---------|------------|-----|
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Vercel (por proyecto) | REST ops + Storage |
| `TPV_PIN` / `TPV_SYNC_KEY` / `TPV_SESSION_SECRET` | Vercel web | Sesión / sync |
| `CARTA_EDIT_PIN` | Vercel web | Editar carta / Total día |
| `ERP_PIN` | Vercel ERP | Gate oficina |
| `RESEND_API_KEY` / `REPORT_EMAIL_*` | Vercel web | Informes |
| `CRON_SECRET` | Vercel web | Purge / crons |
| `VERCEL_TOKEN` | GitHub Secrets | Deploy Actions |

`.gitignore` cubre `.env`, `.env.*`, `.vercel/`, `*.pem` y la clave privada QZ.

### 3.2 Hardcodes conocidos (deuda / riesgo)

| Ubicación | Qué | Severidad | Mitigación recomendada |
|-----------|-----|-----------|------------------------|
| `reservas/src/config.ts` | PIN staff compartido `0912` (mismo hub interno) en cliente | **Alta** | Mover a env / API; no imprimir en UI |
| `web/api/_tpvUsers.js` | `CREATE_USER_PIN` / `HUB_ACCESS_PIN` fallback | **Media** | Solo `process.env.*` sin fallback en código |
| `web/api/_tpvAudit.js` | `ADMIN_PIN` legacy | **Media** | Eliminar; usar `adminPinOk` / env |
| Clientes sync (`tpvSync.js`, etc.) | URL + publishable key Supabase | **Media\*** | Esperado para Realtime; endurecer RLS (ver §4) |

\*Las publishable/anon keys son públicas por diseño en Supabase; **el riesgo real es el RLS demasiado permisivo**, no el hecho de que la key esté en el JS.

**Regla de equipo:** nunca subir `.env`, tokens, ni PINs reales a README / issues / commits.

---

## 4. Supabase — RLS y roles

### 4.1 Tabla operativa `public.ops_kv`

- Clave/valor JSONB compartida por TPV, cocina, jornada, carta, reservas, cierres.
- Migración (`006_ops_kv.sql`): **RLS habilitado** con política `FOR ALL TO anon, authenticated USING (true)`.
- **Riesgo:** cualquier cliente con la publishable/anon key puede, vía PostgREST, leer/escribir el store operativo si esa política sigue activa en el proyecto.
- **Mitigación objetivo (sin desplegar aún):**
  1. Revocar `ALL` a `anon` en `ops_kv`.
  2. Escritura solo con `service_role` desde APIs Vercel.
  3. Realtime: canal acotado / RPC o suscripción autenticada; o fila espejo de “eventos” sin datos sensibles.
  4. Mantener merge TPV (`tpvSync` ↔ `_tpvMerge`) detrás de API + cookie.

### 4.2 `shift_notes`

- RLS ON; **REVOKE** a `anon` / `authenticated`.
- Escritura solo vía API + service role. **Modelo recomendable** para el resto de datos sensibles.

### 4.3 `time_logs` (fichaje RD-ley 8/2019)

- RLS ON con política abierta a `anon`/`authenticated` + `GRANT SELECT, INSERT` (sin UPDATE/DELETE a anon).
- Inmutabilidad práctica desde la app; borrados solo service role / SQL.
- **Mejora:** igualar a `shift_notes` (solo service role) y exponer solo API con sesión TPV.

### 4.4 Storage `menu_images`

- Lectura pública (carta).
- Escritura anon eliminada (`009_menu_images_secure.sql`); upload vía `/api/carta-image` + service role.

### 4.5 ERP (`gastos`, `ingresos`, RRHH, …)

- RLS: deny-by-default para anon; políticas `authenticated` con `auth.uid()`.
- Trigger fuerza `user_id = auth.uid()` en gastos (trazabilidad).
- Gate adicional: cookie `ERP_PIN` en middleware Next.js.

---

## 5. Autenticación y roles TPV

| Mecanismo | Detalle |
|-----------|---------|
| Usuarios | Store `ops_kv` clave `tpv_users` (hashes HMAC, no PIN en claro al cliente) |
| Login | Elegir usuario + PIN → `/api/tpv-auth` → cookie sesión |
| Roles | `central` (caja física), `admin`, `staff` |
| Primer acceso | Usuario seed sin `pinSet` crea su PIN |
| Force update | Versión cliente (`TPV_CLIENT_VERSION` / SW) para echar clientes viejos |
| Cabeceras API | `X-Tpv-Client-Version`, sesión firmada |

**Pendiente:** rate-limit / lockout tras N fallos de PIN; CSP más estricta (hoy permisiva por Font Awesome / QZ / CDN).

Cabeceras baseline en APIs: `web/api/_securityHeaders.js` (HSTS, nosniff, XFO DENY, Referrer-Policy, Permissions-Policy).

---

## 6. Impresión y hardware local

- QZ Tray en el PC de caja firma trabajos vía `/api/qz-sign` (certificado público en repo; **clave privada solo local / gitignored**).
- Impresora `POS-58`; cajón en cobros efectivo.
- El navegador no recibe la private key.

---

## 7. Backups y recuperación

| Capa | Qué | Cadencia |
|------|-----|----------|
| Código | GitHub Actions `daily-backup.yml` → ramas `backup/daily-YYYY-MM-DD` + tags | ~03:00 Europe/Madrid, retención 14 días |
| Datos ops | Supabase (Postgres managed) | Respaldos del plan Supabase (proyecto) |
| Runbook | `docs/RECUPERACION-GITHUB.md` | Clone `main` / rama backup → redeploy Vercel |

El workflow de backup **no** toca `main`, **no** despliega y **no** borra secretos.

---

## 8. CORS y APIs públicas

Varias APIs usan `Access-Control-Allow-Origin: *` o reflejan el `Origin` (carta, time-logs, shift-notes, health).  
Aceptable para lectura pública acotada; **no** debe combinarse con mutaciones sin auth ni con store abierto.

Purge diario (`ops-daily-purge`) y crons deben exigir `CRON_SECRET` / mecanismo equivalente.

---

## 9. Matriz de riesgos (estado actual)

| ID | Riesgo | Severidad | Estado |
|----|--------|-----------|--------|
| R1 | RLS `ops_kv` permisivo + key en cliente | Crítica (diseño) | Documentado; endurecer en cambio dedicado |
| R2 | PIN reservas hardcodeado en bundle | Alta | Documentado; mover a env |
| R3 | Fallbacks PIN hub/create en código servidor | Media | Preferir solo env |
| R4 | Sin rate-limit PIN | Media | Pendiente |
| R5 | `time_logs` escribible con anon | Media | Alinear a service role |
| R6 | CORS amplio en APIs mutables | Baja–Media | Revisar por ruta |
| R7 | Filtrado accidental de `.env` | Mitigado | `.gitignore` + revisión PR |

**Este documento no cambia producción.** Cualquier endurecimiento de RLS o rotación de PIN debe hacerse en un PR acotado, fuera de horario de servicio, con prueba de sync TPV↔KDS.

---

## 10. Checklist pre-merge (seguridad)

- [ ] Diff no introduce secretos / PINs reales / `.env`
- [ ] No reabre escritura anon en Storage
- [ ] No baja `USERS_STORE_VERSION` ni reseeds `tpv_users` sin necesidad
- [ ] APIs nuevas: auth + cabeceras security
- [ ] Smoke: `node web/scripts/test-prod-smoke.js`

---

*Casa Torino OS · seguridad operativa · nov 2026*
