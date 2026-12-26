import { createRateLimiter } from "@/lib/ai/rate-limit";
import { buildAccountExport } from "@/lib/account/export";
import { isAccountDataEnabled } from "@/lib/account/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const limiter = createRateLimiter(
  { windowMs: 60 * 60_000, maxRequests: 5 },
  "account-export"
);
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  if (!isAccountDataEnabled()) return new Response(null, { status: 404 });
  const user = await getCurrentUser();
  if (!user)
    return Response.json(
      { error: "Not authorized." },
      { status: 401, headers }
    );
  if (!(await limiter.check(user.id)).allowed)
    return Response.json(
      { error: "You can download your data 5 times an hour. Try again later." },
      { status: 429, headers }
    );
  try {
    const data = await buildAccountExport(createAdminClient(), user);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        ...headers,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="helpdesk-first-my-data.json"',
      },
    });
  } catch (error) {
    console.error(
      "account export failed",
      error instanceof Error ? error.message : "unknown"
    );
    return Response.json(
      { error: "We couldn't prepare your data. Try again in a few minutes." },
      { status: 500, headers }
    );
  }
}
