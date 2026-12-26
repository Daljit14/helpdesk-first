"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession, recordAudit } from "@/lib/admin/auth";
import { getAiStopState } from "@/lib/admin/ai-stop";
import { MANUAL_STOP_REASON, resetAiStopCache } from "@/lib/ai/stop";
import { setKillSwitch } from "@/lib/autonomy/kill-switches";
import { createAdminClient } from "@/lib/supabase/admin";

type Result = { success: true } | { error: string };
const scopeSchema = z.enum(["organization", "global"]);

async function write(
  session: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>,
  scope: "organization" | "global",
  enabled: boolean
): Promise<Result> {
  const organizationId =
    scope === "organization" ? session.organizationId : null;
  const result = await setKillSwitch(createAdminClient(), {
    scope,
    scopeId: organizationId,
    organizationId,
    enabled,
    reason: enabled ? MANUAL_STOP_REASON : "manual_resume",
    setBy: session.userId,
  });
  if (!result.ok) {
    console.error("AI stop switch write failed", { error: result.error });
    return {
      error: enabled
        ? "AI was NOT stopped. Try again, or use the backup steps in the pilot guide."
        : "AI is still stopped. Try again.",
    };
  }
  resetAiStopCache();
  await recordAudit(session, enabled ? "ai.stop" : "ai.resume", scope);
  revalidatePath("/admin", "layout");
  return { success: true };
}

/** Any staff member can stop their organization's AI: stopping is safe. */
export async function stopAiAction(input: unknown): Promise<Result> {
  const session = await getAdminSession();
  if (!session) return { error: "Sign in again to do this." };
  const scope = scopeSchema.safeParse(input);
  if (!scope.success) return { error: "Invalid request." };
  if (scope.data === "global" && !session.isPlatformAdmin)
    return { error: "Only a platform admin can stop AI everywhere." };
  if (scope.data === "organization") {
    // Keep an automatic pause as it is: it has its own review before resuming.
    const current = await getAiStopState(session);
    if (current.organization) return { success: true };
  }
  return write(session, scope.data, true);
}

/** Starting again needs an admin, and never clears an automatic safety stop. */
export async function resumeAiAction(input: unknown): Promise<Result> {
  const session = await getAdminSession();
  if (!session) return { error: "Sign in again to do this." };
  const scope = scopeSchema.safeParse(input);
  if (!scope.success) return { error: "Invalid request." };
  if (scope.data === "global" && !session.isPlatformAdmin)
    return { error: "Only a platform admin can start AI everywhere." };
  if (scope.data === "organization" && session.role !== "org_admin")
    return { error: "Only an organization admin can start AI again." };
  const state = await getAiStopState(session);
  if (state.readFailed)
    return { error: "Could not read the current state. Try again." };
  const current =
    scope.data === "global" ? state.everywhere : state.organization;
  if (!current) return { success: true };
  if (current.automatic)
    return {
      error:
        "A safety limit stopped this automatically. Review it in the AI Resolution Center first.",
    };
  return write(session, scope.data, false);
}
