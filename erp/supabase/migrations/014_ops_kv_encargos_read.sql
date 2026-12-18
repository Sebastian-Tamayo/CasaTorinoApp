-- Encargos staff: Realtime + pull directo (solo lectura).
-- Mutaciones vía API reservas-casatorino + service_role.
-- No toca la clave `reservas` ni datos existentes.

DROP POLICY IF EXISTS ops_kv_anon_encargos_read ON public.ops_kv;
DROP POLICY IF EXISTS ops_kv_auth_encargos_read ON public.ops_kv;

CREATE POLICY ops_kv_anon_encargos_read ON public.ops_kv
  FOR SELECT
  TO anon
  USING (key = 'encargos');

CREATE POLICY ops_kv_auth_encargos_read ON public.ops_kv
  FOR SELECT
  TO authenticated
  USING (key = 'encargos');

COMMENT ON TABLE public.ops_kv IS
  'Ops Casa Torino. Anon: sync cliente + SELECT reservas/encargos; resto vía service_role.';
