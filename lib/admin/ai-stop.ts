import type { AdminSession } from "./auth";
import { isAutomaticStop } from "@/lib/ai/stop";
import { createAdminClient } from "@/lib/supabase/admin";

export type AiStop = { automatic: boolean; setAt: string };
export type AiStopState = {
  everywhere: AiStop | null;
  organization: AiStop | null;
  readFailed: boolean;
};

type Row = {
  scope: string;
  scope_id: string | null;
  reason: string | null;
  set_at: string;
};

export async function getAiStopState(
  session: Pick<AdminSession, "organizationId">
): Promise<AiStopState> {
  try {
    const result = await createAdminClient()
      .from("ai_kill_switches")
      .select("scope,scope_id,reason,set_at")
      .eq("enabled", true)
      .in("scope", ["global", "organization"])
      .limit(1_000);
    if (result.error) throw result.error;
    const rows = (result.data ?? []) as Row[];
    const toStop = (row: Row | undefined): AiStop | null =>
      row
        ? { automatic: isAutomaticStop(row.reason), setAt: row.set_at }
        : null;
    return {
      everywhere: toStop(rows.find((row) => row.scope === "global")),
      organization: toStop(
        rows.find(
          (row) =>
            row.scope === "organization" &&
            row.scope_id === session.organizationId
        )
      ),
      readFailed: false,
    };
  } catch {
    return { everywhere: null, organization: null, readFailed: true };
  }
}
