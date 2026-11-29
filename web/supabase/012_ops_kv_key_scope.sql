-- =============================================================================
-- Casa Torino — Acotar RLS de ops_kv (anon solo claves de sync cliente)
-- Ejecutar en: Supabase → SQL Editor → Run
-- =============================================================================
-- ANTES DE APLICAR (obligatorio):
--   Vercel (casa-torino-web, reservas, erp) debe tener SUPABASE_SERVICE_ROLE_KEY.
--   Si el backend usa solo ANON_KEY, jornada/carta/tpv_users dejarían de escribirse.
--
-- Qué hace:
--   · anon / authenticated: solo tpv, kitchen, floor_plan, tpvReservaAlerts, tpv_audit
--   · service_role: bypass RLS (APIs Vercel: jornada, carta, users, cierres, …)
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

-- Claves que el navegador (publishable/anon) lee/escribe hoy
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ops_kv TO anon, authenticated;

COMMENT ON TABLE public.ops_kv IS
  'Ops Casa Torino. Anon acotado a claves sync cliente; resto vía service_role.';
