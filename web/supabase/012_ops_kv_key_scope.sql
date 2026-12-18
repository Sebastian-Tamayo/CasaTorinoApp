-- =============================================================================
-- Casa Torino — Acotar RLS de ops_kv (anon solo claves de sync cliente)
-- Ejecutar en: Supabase → SQL Editor → Run
-- =============================================================================
-- ANTES DE APLICAR (obligatorio):
--   1) Vercel (casa-torino-web, reservas-casatorino, casa-torino-app) con
--      SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_SECRET_KEY).
--   2) Verificar: GET https://casa-torino-web.vercel.app/api/ops-health
--      → "keyRole":"service_role" (si dice "anon", NO ejecutar este SQL).
--   3) Verificar reservas: GET .../api/reservas-health → keyRole service_role.
--
-- Qué hace:
--   · anon / authenticated FOR ALL: tpv, kitchen, floor_plan, tpvReservaAlerts, tpv_audit
--   · anon / authenticated FOR SELECT: reservas  (Realtime staff; escritura vía API)
--   · service_role: bypass RLS (jornada, carta, tpv_users, cierres, fiscal, …)
--
-- NO aplica solo: este archivo en Git no cambia la BD hasta que lo ejecutes.
-- =============================================================================

ALTER TABLE public.ops_kv ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_kv_all ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_select ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_insert ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_update ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_delete ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_anon_client_keys ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_auth_client_keys ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_anon_reservas_read ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_auth_reservas_read ON public.ops_kv;

-- Claves que el navegador (publishable/anon) lee/escribe hoy (TPV / KDS / plano)
CREATE POLICY ops_kv_anon_client_keys ON public.ops_kv
  FOR ALL
  TO anon
  USING (
    key = ANY (
      ARRAY[
        'tpv',
        'kitchen',
        'floor_plan',
        'tpvReservaAlerts',
        'tpv_audit'
      ]::text[]
    )
  )
  WITH CHECK (
    key = ANY (
      ARRAY[
        'tpv',
        'kitchen',
        'floor_plan',
        'tpvReservaAlerts',
        'tpv_audit'
      ]::text[]
    )
  );

CREATE POLICY ops_kv_auth_client_keys ON public.ops_kv
  FOR ALL
  TO authenticated
  USING (
    key = ANY (
      ARRAY[
        'tpv',
        'kitchen',
        'floor_plan',
        'tpvReservaAlerts',
        'tpv_audit'
      ]::text[]
    )
  )
  WITH CHECK (
    key = ANY (
      ARRAY[
        'tpv',
        'kitchen',
        'floor_plan',
        'tpvReservaAlerts',
        'tpv_audit'
      ]::text[]
    )
  );

-- Staff reservas / encargos: Realtime + pull directo (solo lectura). Mutaciones vía API + service_role.
DROP POLICY IF EXISTS ops_kv_anon_reservas_read ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_auth_reservas_read ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_anon_encargos_read ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_auth_encargos_read ON public.ops_kv;

CREATE POLICY ops_kv_anon_reservas_read ON public.ops_kv
  FOR SELECT
  TO anon
  USING (key = 'reservas');

CREATE POLICY ops_kv_auth_reservas_read ON public.ops_kv
  FOR SELECT
  TO authenticated
  USING (key = 'reservas');

CREATE POLICY ops_kv_anon_encargos_read ON public.ops_kv
  FOR SELECT
  TO anon
  USING (key = 'encargos');

CREATE POLICY ops_kv_auth_encargos_read ON public.ops_kv
  FOR SELECT
  TO authenticated
  USING (key = 'encargos');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ops_kv TO anon, authenticated;

COMMENT ON TABLE public.ops_kv IS
  'Ops Casa Torino. Anon: sync cliente + SELECT reservas/encargos; resto vía service_role.';
