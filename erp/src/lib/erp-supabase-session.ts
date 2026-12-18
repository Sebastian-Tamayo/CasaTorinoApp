import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/**
 * Tras login ERP solo con PIN, abre sesión Supabase Auth en servidor
 * (RLS: gastos, ingresos, etc.). Requiere ERP_AUTH_EMAIL + ERP_AUTH_PASSWORD en Vercel.
 */
export async function ensureSupabaseErpUser(): Promise<User | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return user;

  const email = String(process.env.ERP_AUTH_EMAIL || "").trim();
  const password = String(process.env.ERP_AUTH_PASSWORD || "").trim();
  if (!email || !password) return null;

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return null;

  const {
    data: { user: after },
  } = await supabase.auth.getUser();
  return after;
}

export const ERP_AUTH_CONFIG_HINT =
  "Configura ERP_AUTH_EMAIL y ERP_AUTH_PASSWORD en Vercel (usuario Supabase del ERP) y vuelve a entrar con el PIN.";