# Casa Torino OS

**Sistema integral de hostelería en producción** — web de marca, TPV multi-dispositivo, cocina (KDS), reservas, fichaje legal y ERP — sin cuotas mensuales de TPV comercial.

| | |
|--|--|
| **Cliente piloto** | Casa Torino · Ceares, Gijón |
| **Estado** | Producción estable |
| **Autor** | Sebastián Olaya Tamayo ([Sebas-Dev](https://github.com/Sebastian-Tamayo)) |
| **Infra** | Vercel Hobby × 3 + Supabase (Postgres / RLS / Storage) |
| **Coste runtime** | ≈ **0 €/mes** (plan Hobby + free tier) |

<p align="center">
  <img src="docs/media/web/logo.jpeg" alt="Casa Torino" width="120" />
</p>

---

## Resumen ejecutivo

**Problema:** un restaurante familiar necesitaba carta online, pedidos en sala sincronizados con cocina, reservas, registro horario (RD-ley 8/2019) y caja/oficina — sin pagar Square/Revo/CoverManager ni mantener tres proveedores desconectados.

**Solución:** monorepo con tres deploys Vercel que comparten Supabase `ops_kv` como bus operativo. El personal entra con PIN; la web pública es tema claro de marca; el TPV y el KDS viven el servicio en tiempo real.

**Prueba de carga real (producción):** fin de semana de terraza con **+2.600 €** de facturación y **+130 comensales** concurrentes, sin caídas de sync TPV↔KDS.

| Módulo | URL producción |
|--------|----------------|
| Web + TPV + Cocina + Fichaje | [casa-torino-web.vercel.app](https://casa-torino-web.vercel.app) |
| Reservas staff | [reservas-casatorino.vercel.app](https://reservas-casatorino.vercel.app) |
| ERP oficina | [casa-torino-app.vercel.app](https://casa-torino-app.vercel.app) |

---

## Arquitectura (Mermaid)

```mermaid
flowchart LR
  subgraph Monorepo["GitHub monorepo main"]
    WEB[web/]
    RES[reservas/]
    ERP[erp/]
  end

  subgraph Vercel["3 proyectos Vercel"]
    VW[casa-torino-web]
    VR[reservas-casatorino]
    VE[casa-torino-app]
  end

  subgraph Supabase["Supabase"]
    PG[(PostgreSQL + RLS)]
    KV[ops_kv / time_logs / shift_notes]
    ST[Storage menu_images]
  end

  HW[QZ Tray → POS-58 / cajón]
  BAK[GitHub Actions · backup/daily-*]

  WEB --> VW
  RES --> VR
  ERP --> VE
  VW --> PG
  VR --> PG
  VE --> PG
  PG --- KV
  PG --- ST
  VW --> HW
  Monorepo --> BAK
```

Flujo de sala (resumen):

```mermaid
sequenceDiagram
  participant Cam as TPV
  participant API as APIs Vercel
  participant KV as ops_kv
  participant Coc as KDS
  participant Pos as POS-58

  Cam->>API: pedido / mesa
  API->>KV: merge CAS
  KV-->>Coc: cocina (solo comida)
  Coc-->>Cam: Listo / pickup
  Cam->>API: cobro + jornada
  Cam->>Pos: ticket + cajón (QZ)
```

Documentación profunda: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · [`docs/SECURITY.md`](./docs/SECURITY.md).

---

## Estructura del monorepo

```text
CasaTorinoApp/
├── web/                 # Landing, interno, TPV, KDS, fichaje, APIs ops
├── reservas/            # React + Vite — agenda del personal
├── erp/                 # Next.js 15 — caja, fiscal, RRHH, docs
├── docs/                # PRD, arquitectura, seguridad, media, screenshots
├── .github/workflows/   # Deploy web/reservas + backup diario
└── .cursor/rules/       # Guardrails de agente (prod / prácticas)
```

| Decisión | Por qué |
|----------|---------|
| **3 roots Vercel** | Env vars y fallos aislados; un solo Git |
| **`ops_kv` JSONB** | Sync multi-móvil sin Redis ni Blob de pago |
| **TPV HTML/JS** | Arranque rápido en móviles de sala |
| **Merge con tombstones** | Varios dispositivos en la misma mesa sin resucitar líneas |
| **QZ Tray** | Impresión térmica y cajón desde el navegador en Windows |
| **Hobby + Free** | Viable para un local; sin cuota SaaS de TPV |

---

## Qué incluye

- **Plano de mesas** interactivo (layout real del local): verde/rojo, camarera asignada + total; sync multi-móvil  
- **TPV** por mesa (móvil + PC), cobro parcial/mixto, cupo menús del día, notas de turno, alerta reserva web  
- **KDS** solo comida; menús 1 o 2 tiempos; PWA  
- **Carta única** web ↔ TPV (edición con PIN)  
- **Reservas** públicas + staff (hora libre / reloj)  
- **Fichaje** entrada/salida (jornada laboral)  
- **ERP** caja TPV, top ventas, fiscal, RRHH, documentos  
- **Backup diario** ~03:00 Madrid → `backup/daily-YYYY-MM-DD` (14 días)

---

## Destacado · Plano de sala (TPV)

Pieza clave del sistema: el **plano interactivo** replica Entrada · Terraza · Barra · zona Reservas. En servicio, cada mesa ocupada muestra **quién atiende** y el **importe**, con sync entre caja y móviles de camarera (Supabase `ops_kv` / Realtime).

<p align="center">
  <img src="./docs/screenshots/tpv/02-plano-sala-desktop.png" alt="Plano de mesas Casa Torino — camareras y totales por mesa (demo)" width="920" />
</p>

<p align="center"><em>Demo con datos ficticios · verde = libre · rojo = ocupada (camarera + total)</em></p>

| Desktop | Mobile |
|---------|--------|
| ![Plano desktop](./docs/screenshots/tpv/02-plano-sala-desktop.png) | ![Plano móvil](./docs/screenshots/tpv/02-plano-sala-mobile.png) |

---

## Capturas

Vistas de portafolio (desktop 1440×900). Internos con **datos ficticios** / demo — sin clientes, empleados ni importes reales de producción. También hay variantes `*-mobile.png` (390×844) en la misma carpeta.

| Módulo | Desktop | Mobile |
|--------|---------|--------|
| **TPV · plano de sala** | ![Plano](./docs/screenshots/tpv/02-plano-sala.png) | ![Plano móvil](./docs/screenshots/tpv/02-plano-sala-mobile.png) |
| Web · hero | ![Hero](./docs/screenshots/web/01-hero.png) | ![Hero móvil](./docs/screenshots/web/01-hero-mobile.png) |
| Web · carta | ![Carta](./docs/screenshots/web/02-carta.png) | ![Carta móvil](./docs/screenshots/web/02-carta-mobile.png) |
| TPV · cuenta | ![TPV](./docs/screenshots/tpv/01-plano.png) | ![TPV móvil](./docs/screenshots/tpv/01-plano-mobile.png) |
| Cocina · KDS | ![KDS](./docs/screenshots/kds/01-monitor.png) | ![KDS móvil](./docs/screenshots/kds/01-monitor-mobile.png) |
| Reservas staff | ![Reservas](./docs/screenshots/reservas/01-agenda.png) | ![Reservas móvil](./docs/screenshots/reservas/01-agenda-mobile.png) |
| ERP · caja (demo) | ![ERP](./docs/screenshots/erp/01-caja.png) | ![ERP móvil](./docs/screenshots/erp/01-caja-mobile.png) |
| Fichaje | ![Fichaje](./docs/screenshots/fichaje/01-entrada.png) | ![Fichaje móvil](./docs/screenshots/fichaje/01-entrada-mobile.png) |

Índice de archivos: [`docs/screenshots/README.md`](./docs/screenshots/README.md).

### Demo en vídeo (material existente)

Grabaciones reales del local — en GitHub suelen ofrecerse como descarga:

| | |
|--|--|
| TPV físico | [MP4](./docs/media/Tpv/TPV%20Fisico%20%28demostracion%20en%20directo%20en%20restaurante%20-%20descarga%29.MP4) |
| TPV camarera | [MOV](./docs/media/Tpv/tpv%20camarera%20%28demostracion%20en%20directo%20en%20restaurante%20-%20descarga%29.mov) |
| KDS | [MOV](./docs/media/KDS/cocina%20%28demostracion%20en%20directo%20en%20restaurante%20-%20descarga%29.mov) |
| ERP GIF | ![ERP](./docs/media/erp/demo-video.gif) |

---

## Documentación

| Doc | Contenido |
|-----|-----------|
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | Flujos TPV, KDS, reservas, fichaje, ERP |
| [`docs/SECURITY.md`](./docs/SECURITY.md) | RLS, secretos, PIN, backups, riesgos |
| [`docs/PRD.md`](./docs/PRD.md) | Documento madre de producto |
| [`docs/DOSSIER-TECNICO-COMERCIAL.md`](./docs/DOSSIER-TECNICO-COMERCIAL.md) | Dossier técnico + comercial |
| [`docs/ESPECIFICACIONES-TECNICAS.md`](./docs/ESPECIFICACIONES-TECNICAS.md) | Anexo técnico |
| [`docs/MAPA-CODIGO.md`](./docs/MAPA-CODIGO.md) | Dónde tocar código |
| [`docs/RECUPERACION-GITHUB.md`](./docs/RECUPERACION-GITHUB.md) | Recuperación desde GitHub |
| [`docs/ORGANIZACION.md`](./docs/ORGANIZACION.md) | Ramas y operación |

> **GitHub (`main`) es la copia maestra del código.** Secretos solo en Vercel / Supabase / GitHub Secrets.

---

## Stack

| Capa | Tecnología |
|------|------------|
| Web / TPV / KDS | HTML/JS + Vercel Serverless |
| Reservas | React 19, Vite, Supabase `ops_kv` |
| ERP | Next.js 15, Tailwind, Supabase Auth + RLS |
| Datos | `ops_kv`, `time_logs`, `shift_notes`, Storage |
| Hardware | QZ Tray → POS-58 |
| CI | GitHub Actions (deploy + backup diario) |

---

## Desarrollo / deploy (staff)

```bash
# Clonar
git clone https://github.com/Sebastian-Tamayo/CasaTorinoApp.git

# Smoke (web)
node web/scripts/test-prod-smoke.js

# Deploy web (ejemplo)
cd web && bash scripts/assert-light-theme.sh && bash scripts/deploy-web.sh
```

Nunca subir `.env`, PINs reales ni tokens. Features: rama `cursor/<nombre>-580d` → PR → `main`.

---

<p align="center">
  <img src="docs/media/erp/logo.jpeg" alt="Casa Torino ERP" width="72" />
  &nbsp;&nbsp;
  <img src="docs/media/reservas/logo.jpg" alt="Reservas" width="72" />
</p>

<p align="center"><sub>Casa Torino · Ceares, Gijón · Sabor que deja huella</sub></p>
