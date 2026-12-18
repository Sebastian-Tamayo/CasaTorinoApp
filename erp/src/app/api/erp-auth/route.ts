import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import {
  ERP_PIN_COOKIE,
  ERP_PIN_MAX_AGE,
  expectedErpPin,
} from "@/lib/erp-auth";
import type { Database } from "@/types/database";

export const dynamic = "force-dynamic";

function supabaseOnRequest(request: NextRequest) {
  const cookieUpdates: {
    name: string;
    value: string;
    options: Parameters<NextResponse["cookies"]["set"]>[2];
  }[] = [];

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookieUpdates.push(...cookiesToSet);
        },
      },
    },
  );

  return { supabase, cookieUpdates };
}

function applyCookieUpdates(
  res: NextResponse,
  cookieUpdates: ReturnType<typeof supabaseOnRequest>["cookieUpdates"],
) {
  cookieUpdates.forEach(({ name, value, options }) => {
    res.cookies.set(name, value, options);
  });
}

async function signInErpSupabaseIfConfigured(
  request: NextRequest,
): Promise<ReturnType<typeof supabaseOnRequest>["cookieUpdates"]> {
  const email = String(process.env.ERP_AUTH_EMAIL || "").trim();
  const password = String(process.env.ERP_AUTH_PASSWORD || "").trim();
  if (!email || !password) return [];

  const { supabase, cookieUpdates } = supabaseOnRequest(request);
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    console.warn("[erp-auth] Supabase sign-in:", error.message);
    return [];
  }
  return cookieUpdates;
}

export async function GET(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const ok = cookie.split(";").some((c) => c.trim() === `${ERP_PIN_COOKIE}=1`);
  const res = NextResponse.json({ ok, maxAgeHours: 24 });
  if (ok) {
    // Sliding renewal — ERP abierto toda la jornada
    res.cookies.set(ERP_PIN_COOKIE, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: ERP_PIN_MAX_AGE,
    });
  }
  return res;
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const pin = String(body.pin || "").trim();
  const refresh = Boolean(body.refresh);
  const cookie = request.headers.get("cookie") || "";
  const hasSession = cookie
    .split(";")
    .some((c) => c.trim() === `${ERP_PIN_COOKIE}=1`);

  if (refresh) {
    if (!hasSession) {
      return NextResponse.json(
        { ok: false, error: "Sesión caducada" },
        { status: 401 },
      );
    }
    const res = NextResponse.json({ ok: true, refreshed: true });
    res.cookies.set(ERP_PIN_COOKIE, "1", {
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: ERP_PIN_MAX_AGE,
    });
    return res;
  }

  const expected = expectedErpPin();

  if (!expected || pin !== expected) {
    return NextResponse.json({ ok: false, error: "PIN incorrecto" }, { status: 401 });
  }

  const authCookies = await signInErpSupabaseIfConfigured(request);
  const res = NextResponse.json({ ok: true });
  applyCookieUpdates(res, authCookies);
  res.cookies.set(ERP_PIN_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: ERP_PIN_MAX_AGE,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ERP_PIN_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: true,
    path: "/",
    maxAge: 0,
  });
  return res;
}
