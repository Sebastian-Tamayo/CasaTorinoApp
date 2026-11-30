# Arquitectura — Casa Torino OS

Detalle técnico de los flujos críticos del monorepo. Complementa el README raíz y el PRD (`docs/PRD.md`).

---

## 1. Vista de sistema

Tres aplicaciones Vercel comparten el mismo proyecto Supabase (Postgres + Storage). El monorepo es la fuente de verdad en GitHub (`main`).

```mermaid
flowchart TB
  subgraph Clients
    Web[Web pública]
    TPV[TPV móvil / PC]
    KDS[Cocina KDS]
    Staff[Reservas staff]
    ERP[ERP oficina]
  end

  subgraph Vercel
    W[casa-torino-web]
    R[reservas-casatorino]
    E[casa-torino-app]
  end

  subgraph Data["Supabase"]
    KV[(ops_kv)]
    TL[(time_logs)]
    SN[(shift_notes)]
    ST[(Storage menu_images)]
    ERPT[(gastos / ingresos / RRHH)]
  end

  HW[QZ Tray → POS-58 / cajón]
  GH[GitHub Actions backup]

  Web --> W
  TPV --> W
  KDS --> W
  Staff --> R
  ERP --> E
  W --> KV
  W --> TL
  W --> SN
  W --> ST
  R --> KV
  E --> ERPT
  E --> KV
  TPV --> HW
  GH -.->|backup/daily-*| GH
```

| Root | Deploy | Responsabilidad |
|------|--------|-----------------|
| `web/` | casa-torino-web | Landing, interno, TPV, KDS, fichaje, APIs ops |
| `reservas/` | reservas-casatorino | Agenda personal + API reservas / capacidad / alertas |
| `erp/` | casa-torino-app | Caja, P&L, fiscal, RRHH, documentos |

---

## 2. Persistencia operativa (`ops_kv`)

Patrón **key → JSONB** (sustituye Blob / Edge Config):

| Key | Productores | Consumidores |
|-----|-------------|--------------|
| `tpv` | TPV sync / merge | Todos los dispositivos TPV, ERP (lectura caja) |
| `kitchen` | `api/kitchen.js` | KDS + pickup TPV |
| `jornada` | `api/tpv-jornada.js` | TPV cobro, cupo menús, ERP |
| `cierres` | Fin de jornada | ERP / informes |
| `carta` | Editar carta TPV | Web pública + TPV |
| `tpv_users` | Auth TPV | Gate PIN (hashes) |
| `floor_plan` | Plano / waiters | TPV plano |
| reservas (según store) | App reservas + web | Staff + alerta TPV |

Lectura/escritura servidor: `web/api/_opsStore.js` (REST PostgREST, preferencia service role).  
Realtime (notificaciones): clientes con publishable key escuchan cambios de fila (ver riesgos en `docs/SECURITY.md`).

---

## 3. Flujo crítico — TPV por mesa

```mermaid
sequenceDiagram
  participant C as Camarera (tpv.html)
  participant API as /api/tpv-sync + merge
  participant KV as ops_kv.tpv
  participant Peer as Otro móvil / PC

  C->>C: PIN → sesión cookie
  C->>C: loadMesaIntoState / cart local
  C->>API: stampMesa (updatedAt, tombstones removed)
  API->>KV: CAS / merge _tpvMerge
  KV-->>Peer: poll / realtime
  Peer->>Peer: merge espejo tpvSync.js
```

**Decisiones:**

- Varios dispositivos en la misma mesa: merge con tombstones (`removed`); no resucitar líneas borradas.
- `stampMesa` / lecturas: no inflar `updatedAt` en poll pasivo.
- Cobro: registra en jornada, abre cajón si efectivo, limpia mesa / libera camarera (`releaseMesaAssignment`).
- Force-update de cliente alinea `TPV_CLIENT_VERSION`, `tpv-version.json`, `_tpvVersion.js`, `SW_VERSION`.

Archivos clave: `web/tpv.html`, `web/tpvSync.js`, `web/api/tpv-sync.js`, `web/api/_tpvMerge.js`, `web/api/tpv-jornada.js`.

### 3.1 Plano de mesas (asignación de camarera)

Layout fijo del local (Entrada · Terraza · Barra · Reservas) en `web/planoMesas.js` + modal en `tpv.html`.

- Verde = libre · Rojo = ocupada → muestra **camarera** + **total** de la cuenta.
- Persistencia: `ops_kv.floor_plan` (waiters + layout); carritos siguen en `ops_kv.tpv`.
- Lectura/escritura directa PostgREST + Realtime (ahorro CPU Hobby); fallback poll.
- Modos: TPV central (caja) vs móvil camarera; aviso si la mesa es de un compañero.
- Captura portafolio: `docs/screenshots/tpv/02-plano-sala*`.

---

## 4. Flujo crítico — Envío a cocina (KDS)

```mermaid
sequenceDiagram
  participant T as TPV
  participant KAPI as /api/kitchen
  participant KV as ops_kv.kitchen
  participant K as cocina.html

  T->>T: sendToKitchen (solo categoryType comida)
  T->>KAPI: create / append pedido
  KAPI->>KV: pedido + cursos (menú 1º/2º si aplica)
  KV-->>K: sync kitchenSync
  K->>KAPI: Listo / deshacer
  KAPI-->>T: pickup / vibración
```

**Reglas de negocio:**

- Postres, bebidas, cafés → barra (`bebida`); no van al KDS por defecto.
- Platos → cocina (`comida`).
- «Varios»: la camarera elige barra/cocina al añadir.
- Menú español: 2 tiempos; menú colombiano / fin de semana: 1 tiempo.

Archivos: `web/tpv.html` (`categoryTypeOf`, `sendToKitchen`), `web/api/kitchen.js`, `web/cocina.html`, `web/kitchenSync.js`.

---

## 5. Flujo crítico — Reservas + alerta TPV

```mermaid
sequenceDiagram
  participant W as reservar.html
  participant RA as reservas API
  participant KV as ops_kv
  participant S as StaffPage / modal TPV
  participant T as TPV alerta

  W->>RA: POST nombre+fecha+hora+pax (tel opcional)
  RA->>KV: createReserva
  RA->>KV: pushTpvReservaAlert
  KV-->>T: reservaAlertSync (banner amarillo)
  S->>RA: CRUD staff (hora libre type=time)
```

- Franjas: comida 12:00–15:30 · cena 19:00–22:30.
- Capacidad por franja: `reservas-capacity` / env `RESERVAS_SLOT_CAPACITY`.
- Alta rápida también desde modal Reservas del TPV (`reservasQuickForm`).

---

## 6. Flujo crítico — Fichaje (RD-ley 8/2019)

- UI: `web/fichaje.html` (+ acceso desde TPV).
- API: `web/api/time-logs.js` → tabla `time_logs` (entrada/salida + `logged_at` Europe/Madrid).
- Diseño: append-only desde la app; conservación ≥ 4 años (política operativa + backups Supabase).
- Cumple el espíritu del art. 34.9 ET: marca temporal, identificación por nombre, accesible para consulta.

---

## 7. Flujo crítico — ERP / caja

```mermaid
flowchart LR
  Cobro[Cobro TPV] --> Jornada[ops_kv.jornada]
  Fin[Fin jornada] --> Cierres[ops_kv.cierres]
  Jornada --> Bridge[erp ops-kv bridge]
  Cierres --> Bridge
  Bridge --> UI[ERP Caja / Top ventas]
  Auth[Supabase Auth + ERP_PIN] --> UI
  UI --> Gastos[(gastos / ingresos)]
```

- Bridge: `erp/src/lib/ops-kv.ts` lee el mismo store que el TPV.
- Contabilidad propia con RLS por `auth.uid()`.
- Informes email (Resend): cierre domingo / catch-up; ver `docs/INFORMES-EMAIL.md`.

---

## 8. Impresión ticket / cajón

1. TPV construye payload ESC/POS (`printService.js`).
2. QZ Tray (local) pide firma a `/api/qz-sign`.
3. Impresora Windows `POS-58` (58 mm, ~24 columnas útiles).
4. Cobro efectivo → `openCashDrawer` en el mismo flujo.

---

## 9. CI / CD y backups

| Workflow | Trigger | Efecto |
|----------|---------|--------|
| `deploy-casa-torino-web.yml` | push `web/**` → `main` | Deploy + alias producción |
| `deploy-reservas-casatorino.yml` | paths reservas | Deploy reservas |
| `daily-backup.yml` | cron 01:00/02:00 UTC | `backup/daily-YYYY-MM-DD` |

Reglas de equipo: features en `cursor/<nombre>-580d` → PR → `main`; no force-push a `main`; no experimentos en horario de servicio.

---

## 10. Decisiones de stack (por qué)

| Decisión | Motivo |
|----------|--------|
| Monorepo + 3 Vercel | Aislar env vars y fallos; un solo Git |
| Hobby Vercel + Supabase free | Coste ≈ 0 €/mes para un local |
| `ops_kv` JSONB | Un store para sync multi-dispositivo sin Redis |
| HTML/JS TPV | Carga rápida en móviles de sala; sin build frágil |
| Next ERP / Vite reservas | UX de oficina y agenda con componentes modernos |
| QZ Tray | Único puente fiable browser → POS térmica en Windows |

---

## 11. Mapa rápido de código

Ver `docs/MAPA-CODIGO.md`. Entradas frecuentes:

| Necesidad | Empezar en |
|-----------|------------|
| Bug mesa / sync | `tpvSync.js` + `_tpvMerge.js` |
| No llega a cocina | `sendToKitchen` + `api/kitchen.js` |
| Ticket | `printService.js` + `api/qz-sign` |
| Carta web | `carta-public.js` + `api/carta.js` |
| Auth PIN | `api/tpv-auth.js` + `_tpvUsers.js` |

---

*Casa Torino OS · arquitectura · nov 2026*
