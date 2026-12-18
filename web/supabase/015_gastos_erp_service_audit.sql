-- Casa Torino — gastos desde ERP con service_role (nóminas vía PIN, sin sesión Auth en navegador)
-- Permite INSERT con user_id explícito si no hay auth.uid() (service_role bypass RLS).

CREATE OR REPLACE FUNCTION public.set_gasto_user_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.user_id := auth.uid();
      RETURN NEW;
    END IF;

    IF NEW.user_id IS NULL THEN
      RAISE EXCEPTION 'user_id obligatorio para gastos sin sesión Auth (ERP service).';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.user_id) THEN
      RAISE EXCEPTION 'user_id no válido en auth.users.';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.user_id := OLD.user_id;
    NEW.created_at := OLD.created_at;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.set_gasto_user_id() IS
  'Sesión Auth → user_id = auth.uid(). ERP service_role → user_id en fila (auditoría).';