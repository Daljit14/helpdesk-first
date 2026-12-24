import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { ensureRequesterMembership } from "@/lib/org/membership";
import { safeNextPath } from "@/lib/auth/paths";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // An emailed reset link carries the account and a single-use token.
  const code =
    params.get("account") && params.get("token")
      ? `recovery.${params.get("account")}~${params.get("token")}`
      : params.get("code");
  const next = safeNextPath(params.get("next"));

  if (!isSupabaseConfigured() || !code) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error?.code === "email_not_confirmed" && data.user?.email) {
    const confirm = new URL("/check-email", request.url);
    confirm.searchParams.set("email", data.user.email);
    confirm.searchParams.set("next", next);
    return NextResponse.redirect(confirm);
  }

  if (error) {
    return NextResponse.redirect(
      new URL(
        next === "/reset-password"
          ? "/forgot-password?error=expired"
          : "/login?error=sso",
        request.url
      )
    );
  }

  if (data.user) await ensureRequesterMembership(data.user, supabase);
  return NextResponse.redirect(new URL(next, request.url));
}
