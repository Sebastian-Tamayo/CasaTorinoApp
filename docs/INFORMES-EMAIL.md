# Informes de ventas por email

Correo automático a **cafebartorino@gmail.com** con el resumen tipo ERP, legible en móvil.

## Qué incluye (semanal y mensual)

| Bloque | Semanal | Mensual |
|---|---|---|
| Total ventas, tickets, comida/bebida | Sí | Sí |
| Efectivo / tarjeta / propina | Sí | Sí |
| Productos más vendidos (top 15) | Sí | Sí |
| Desglose temporal | **Por día** (lun–dom) | **Por semana** del mes |
| Pico de mesas ocupadas | Hora con más mesas distintas cobradas **por día** | Mejor pico **por semana** (día + hora) |

Fuente: **cierres de jornada** TPV en Supabase `ops_kv` (`cierres`).

### Cómo se asigna cada día

1. Se cogen los **cierres de jornada** (uno por cada vez que cierran caja).
2. Ese cierre cuenta en el **día operativo en que abrieron** la jornada (08:00–08:00 Madrid).
3. Ejemplo: abren el **domingo** y cierran el **lunes** (da igual la hora) → **jornada del domingo**.
4. La semana del informe es **lunes → domingo** (7 filas).
5. Si el domingo aún no se ha cerrado, el informe también puede sumar la **jornada viva**.

## Cuándo se envía

Destinatario fijo: **cafebartorino@gmail.com**.

1. **Semanal (garantizado):** **lunes ~14:00 Europe/Madrid**
   (cron `0 13 * * *` UTC → 14:00 en invierno / 15:00 en verano).
   Ventana lun 13–15. Para entonces el domingo ya está cerrado.
   - Martes 07–12 Madrid: catch-up si el lunes falló.
   - Si un envío previo fue prematuro o el domingo salió a 0 € → reenvía.
2. **Semanal (opcional temprano):** al cerrar la jornada abierta el domingo
   (TPV fin de caja; opsDay domingo). No dispara al cerrar el sábado de madrugada.
3. **Mensual:** día **1** del mes ~08:00 Madrid.

Diagnóstico: `GET /api/ops-health?informe=1`  
Reenviar: `GET /api/ops-health?informeCatchup=1&force=1`

## Configurar envío (Vercel · proyecto `casa-torino-web`)

| Variable | Valor |
|---|---|
| `RESEND_API_KEY` | API key de [resend.com](https://resend.com) |
| `REPORT_EMAIL_FROM` | Dominio verificado, p. ej. `Casa Torino <informes@tudominio.com>` |

El destinatario está fijado en código a `cafebartorino@gmail.com` (no depende de env).

## Checklist próximos lanzamientos

1. No tocar el gate de versión de `/api/kitchen` create (TPV→cocina).
2. Informe = suma de **cierres de jornada**; día = apertura (cierre lunes de jornada domingo = domingo ops).
3. Semanal garantizado lunes ~14:00 Madrid; opcional al cerrar jornada domingo.
4. Cuidado con cuota CDN Hobby.

<!-- redeploy-cierre-domingo -->
