import { timingSafeEqual } from "node:crypto";
import { isAutonomyEnabled } from "@/lib/autonomy/config";
import { processDueRuns, reapExpiredLeases } from "@/lib/autonomy/orchestrator";
import { reclaimExpiredDeviceJobs } from "@/lib/device-agent/server/jobs";
import { isNotificationsEnabled } from "@/lib/admin/flags";
import { dispatchPending } from "@/lib/notifications/dispatch";
import { scanSla } from "@/lib/notifications/sla-scan";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  handOffOverdueAiTickets,
  isAiTicketDeadlineEnabled,
} from "@/lib/tickets/ai-deadline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * The work that can't wait for a daily job. Supabase calls it every minute
 * (`supabase/ops/worker-schedule.sql`). Each part keeps its own switch, and one
 * failing part doesn't stop the others.
 */
export async function GET(request: Request) {
  if (!authorized(request))
    return Response.json({ error: "Unauthorized." }, { status: 401 });

  const admin = createAdminClient();
  const parts: [string, boolean, () => Promise<unknown>][] = [
    [
      "runs",
      isAutonomyEnabled(),
      async () => {
        await reapExpiredLeases(admin);
        await reclaimExpiredDeviceJobs(admin);
        return processDueRuns(admin);
      },
    ],
    [
      "aiTimeLimit",
      isAiTicketDeadlineEnabled(),
      () => handOffOverdueAiTickets(admin),
    ],
    // Last, so hand-offs made above are sent in the same minute.
    [
      "notifications",
      isNotificationsEnabled(),
      async () => {
        await scanSla();
        return dispatchPending({ limit: 50 });
      },
    ],
  ];
  const result: Record<string, unknown> = {};
  let failed = false;
  for (const [name, enabled, run] of parts) {
    if (!enabled) {
      result[name] = "off";
      continue;
    }
    try {
      result[name] = await run();
    } catch (error) {
      failed = true;
      result[name] = "failed";
      console.error(
        "worker part failed",
        name,
        error instanceof Error ? error.message : "unknown"
      );
    }
  }
  return Response.json(result, {
    status: failed ? 500 : 200,
    headers: { "Cache-Control": "no-store" },
  });
}
