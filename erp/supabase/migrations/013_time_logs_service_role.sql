-- =============================================================================
-- Casa Torino — time_logs solo vía service_role (como shift_notes)
-- Ejecutar en: Supabase → SQL Editor → Run
-- =============================================================================
-- REQUIERE SUPABASE_SERVICE_ROLE_KEY en Vercel (proyecto web).
-- La API /api/time-logs ya exige sesión TPV; con este SQL el PostgREST
-- anon deja de poder INSERT/SELECT directo.
-- =============================================================================

ALTER TABLE public.time_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS time_logs_all ON public.time_logs;

REVOKE ALL ON public.time_logs FROM anon;
REVOKE ALL ON public.time_logs FROM authenticated;

COMMENT ON TABLE public.time_logs IS
  'Fichaje RD-ley 8/2019. Sin acceso anon; API + service_role.';
