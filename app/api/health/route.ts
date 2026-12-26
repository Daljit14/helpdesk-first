import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 4_000;

/** For uptime checks: 200 when the app can read its database, else 503. */
export async function GET() {
  let ok = false;
  try {
    const { error } = await createAdminClient()
      .from("organizations")
      .select("id")
      .limit(1)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    ok = !error;
    if (error) console.error("health check failed", error.message);
  } catch (error) {
    console.error(
      "health check failed",
      error instanceof Error ? error.message : "unknown"
    );
  }
  return Response.json(
    { ok },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
