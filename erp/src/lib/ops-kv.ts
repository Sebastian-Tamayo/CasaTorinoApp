/**
 * Lectura de public.ops_kv en Supabase (mismo store que el TPV).
 * Prefer service role; anon también funciona por RLS de ops_kv.
 */

function cleanToken(raw: string | undefined | null): string {
  let t = String(raw || "").trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    t = t.slice(1, -1);
  }
  return t.trim();
}

function supabaseConfig() {
  const url = cleanToken(
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  ).replace(/\/$/, "");
  const key = cleanToken(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      "",
  );
  return { url, key };
}

export function hasOpsKvConfig(): boolean {
  const { url, key } = supabaseConfig();
  return Boolean(url && key);
}

/** Rol de la key de servidor (sin exponer secreto). Antes de SQL 012 → service_role. */
export function getOpsKvKeyRole():
  | "service_role"
  | "anon"
  | "authenticated"
  | "unknown"
  | "none" {
  const { key } = supabaseConfig();
  if (!key) return "none";
  if (key.startsWith("sb_secret_") || key.startsWith("sb_service_")) {
    return "service_role";
  }
  if (key.startsWith("sb_publishable_")) return "anon";
  const parts = key.split(".");
  if (parts.length >= 2) {
    try {
      const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
      const json = Buffer.from(b64 + pad, "base64").toString("utf8");
      const payload = JSON.parse(json) as { role?: string };
      const role = String(payload.role || "").trim();
      if (
        role === "service_role" ||
        role === "anon" ||
        role === "authenticated"
      ) {
        return role;
      }
    } catch {
      /* ignore */
    }
  }
  return "unknown";
}

/** Lee el JSON de una clave ops_kv. null si no existe. */
export async function getOpsKvJson<T = unknown>(
  key: string,
): Promise<T | null> {
  const { url, key: apiKey } = supabaseConfig();
  if (!url || !apiKey) {
    throw new Error(
      "Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (o ANON) en el ERP",
    );
  }
  const endpoint =
    `${url}/rest/v1/ops_kv?key=eq.${encodeURIComponent(key)}` +
    `&select=key,value,updated_at`;
  const r = await fetch(endpoint, {
    method: "GET",
    cache: "no-store",
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
  });
  const text = await r.text();
  let data: unknown = null;
  if (text && text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!r.ok) {
    let msg = `supabase ${r.status}`;
    if (data && typeof data === "object") {
      const d = data as { message?: unknown; error?: unknown };
      const candidate = d.message ?? d.error;
      if (typeof candidate === "string" && candidate.trim()) msg = candidate;
    } else if (typeof data === "string" && data.trim()) {
      msg = data;
    }
    throw new Error(msg);
  }
  if (!Array.isArray(data) || !data.length) return null;
  const row = data[0] as { value?: T };
  return row?.value ?? null;
}

/** Escribe / actualiza una clave ops_kv (upsert). */
export async function setOpsKvJson(key: string, value: unknown): Promise<void> {
  const { url, key: apiKey } = supabaseConfig();
  if (!url || !apiKey) {
    throw new Error(
      "Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (o ANON) en el ERP",
    );
  }
  const endpoint = `${url}/rest/v1/ops_kv?on_conflict=key`;
  const r = await fetch(endpoint, {
    method: "POST",
    cache: "no-store",
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      key,
      value,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    let msg = `supabase ${r.status}`;
    try {
      const data = text ? JSON.parse(text) : null;
      if (data && typeof data === "object") {
        const d = data as { message?: unknown; error?: unknown };
        const candidate = d.message ?? d.error;
        if (typeof candidate === "string" && candidate.trim()) msg = candidate;
      } else if (text.trim()) {
        msg = text;
      }
    } catch {
      if (text.trim()) msg = text;
    }
    throw new Error(msg);
  }
}
