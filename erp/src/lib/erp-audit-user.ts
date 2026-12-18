import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const AUTO_ERP_EMAIL = "erp-auditoria@casatorino.app";

/**
 * UUID para user_id en gastos/ingresos insertados con service_role (p. ej. liquidar nómina).
 * Orden: ERP_AUDIT_USER_ID → primer usuario Auth → crear usuario técnico automático.
 */
export async function resolveErpAuditUserId(
  admin: SupabaseClient<Database>,
): Promise<{ userId: string } | { error: string }> {
  const fixed = String(process.env.ERP_AUDIT_USER_ID || "").trim();
  if (fixed) {
    const { data, error } = await admin.auth.admin.getUserById(fixed);
    if (error) return { error: error.message };
    if (data?.user?.id) return { userId: data.user.id };
    return { error: "ERP_AUDIT_USER_ID no existe en Supabase Auth." };
  }

  const { data: list, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1,
  });
  if (listError) return { error: listError.message };
  const existing = list?.users?.[0];
  if (existing?.id) return { userId: existing.id };

  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email: AUTO_ERP_EMAIL,
      password: randomUUID(),
      email_confirm: true,
      user_metadata: { source: "erp_service_auto" },
    });

  if (createError) {
    return {
      error: `No hay usuarios Auth y no se pudo crear el técnico: ${createError.message}`,
    };
  }
  const id = created.user?.id;
  if (!id) {
    return { error: "Supabase no devolvió id al crear usuario técnico ERP." };
  }
  return { userId: id };
}