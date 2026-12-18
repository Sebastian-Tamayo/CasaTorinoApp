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

### 3.2 Hardcodes / mitigaciones aplicadas

| Ubicación | Qué | Estado |
|-----------|-----|--------|
| `reservas/src/config.ts` | `STAFF_PIN` vía `VITE_STAFF_PIN` (fallback `0912`); UI ya no imprime el número | Mitigado parcial |
| `web/api/_tpvUsers.js` | `CREATE_USER_PIN` / `HUB_ACCESS_PIN` leen env; fallback solo si falta env | Mitigado parcial |
| `web/api/_tpvAudit.js` | `ADMIN_PIN` legacy eliminado | Hecho |
| `web/api/tpv-auth.js` | Rate-limit PIN (~80 / 15 min / IP) + CORS allowlist | Hecho |
| Clientes sync (`tpvSync.js`, etc.) | Publishable key + escritura directa `ops_kv` (Hobby CPU) | **No se puede cerrar del todo** sin rediseño; ver SQL `012` acotado |

\*Las publishable/anon keys son públicas por diseño en Supabase; el riesgo real es un RLS demasiado permisivo.

**Regla de equipo:** nunca subir `.env`, tokens, ni PINs reales a README / issues / commits.

---

## 4. Supabase — RLS y roles

### 4.1 Tabla operativa `public.ops_kv`

- Clave/valor JSONB compartida por TPV, cocina, jornada, carta, reservas, cierres.
- Migración (`006_ops_kv.sql`): **RLS habilitado** con política `FOR ALL TO anon, authenticated USING (true)` (estado histórico).
- El navegador **escribe** `tpv` / `floor_plan` / alertas / audit a propósito (ahorro CPU Hobby). Cerrar anon por completo rompería sala.
- **Mitigación acotada:** `web/supabase/012_ops_kv_key_scope.sql` (+ `014` encargos)
  - anon **FOR ALL:** `tpv`, `kitchen`, `floor_plan`, `tpvReservaAlerts`, `tpv_audit`
  - anon **FOR SELECT:** `reservas`, `encargos` (Realtime staff; escritura solo API)
  - `jornada`, `carta`, `tpv_users`, `cierres`, `fiscal`, … → solo `service_role`
- **Aplicar SQL (automatizado):** workflow `.github/workflows/supabase-migrate.yml`
  - Secreto repo `SUPABASE_DB_URL` (URI Postgres, Session mode) — una vez.
  - Push a `main` con cambios en `web/supabase/**` o Actions → **Supabase migrate**.
  - Script: `web/scripts/apply-supabase-sql.mjs` (tabla `schema_migrations_casatorino`).
- **Checklist si aún no hay secret / primera vez 012:**
  1. Vercel (`casa-torino-web`, `reservas-casatorino`, `casa-torino-app`): `SUPABASE_SERVICE_ROLE_KEY` presente.
  2. `GET /api/ops-health` → `"keyRole":"service_role"` y `"rls012Ready":true`.
  3. `GET` reservas `/api/reservas-health` → mismo `keyRole`.
  4. Workflow migrate (o SQL Editor) para `012` / `014`.
  5. Verificar con `node web/scripts/test-ops-kv-rls-probe.js` → `serverKeysLeakedToAnon: []` y `encargosSelectOk`.

### 4.2 `shift_notes`

- RLS ON; **REVOKE** a `anon` / `authenticated`.
- Escritura solo vía API + service role. **Modelo recomendable** para el resto de datos sensibles.

### 4.3 `time_logs` (fichaje RD-ley 8/2019)

- API `/api/time-logs` exige sesión TPV.
- SQL opcional `013_time_logs_service_role.sql`: igualar a `shift_notes` (REVOKE anon). Requiere service role en Vercel.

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
| R1 | RLS `ops_kv` permisivo + key en cliente | Crítica (diseño) | SQL `012` listo; **aplicar a mano** tras verificar service role |
| R2 | PIN reservas en bundle | Alta | `VITE_STAFF_PIN` + sin eco en UI; fallback `0912` |
| R3 | Fallbacks PIN hub/create | Media | Env preferente; fallback para no tumbar prod |
| R4 | Rate-limit PIN | Media | **Hecho** (`_pinRateLimit`, 80/15 min) |
| R5 | `time_logs` anon | Media | SQL `013` listo (manual) |
| R6 | CORS amplio | Baja–Media | Allowlist en auth / fichaje / notas / purge |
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
