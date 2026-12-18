import { hasErpPinSession } from "@/lib/erp-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";

export type ErpAccessError = { error: string };

/** Datos ERP (RRHH, etc.) solo con PIN válido + service role en servidor. */
export async function requireErpDataAccess(): Promise<ErpAccessError | null> {
  if (!(await hasErpPinSession())) {
    return { error: "Sesión ERP caducada. Vuelve a introducir el PIN." };
  }
  try {
    createServiceRoleClient();
    return null;
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "No se pudo conectar a la base de datos del ERP.",
    };
  }
}

export async function getErpServiceClient() {
  const denied = await requireErpDataAccess();
  if (denied) throw new Error(denied.error);
  return createServiceRoleClient();
}