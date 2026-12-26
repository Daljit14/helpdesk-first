import { timingSafeEqual } from "node:crypto";
import { processDueAccountDeletions } from "@/lib/account/deletion";
import { isAccountDeletionEnabled } from "@/lib/account/flags";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request) {
  if (!authorized(request))
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  if (!isAccountDeletionEnabled())
    return Response.json({ skipped: true }, { headers });
  try {
    const result = await processDueAccountDeletions(createAdminClient());
    return Response.json(result, {
      status: result.failed ? 500 : 200,
      headers,
    });
  } catch (error) {
    console.error(
      "account deletion sweep failed",
      error instanceof Error ? error.message : "unknown"
    );
    return Response.json({ error: "Sweep failed." }, { status: 500, headers });
  }
}
