import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Two kinds of rows live in ai_kill_switches. A person presses the stop button
 * (or runs the SQL in the pilot guide), or a safety limit trips by itself. The
 * automatic ones carry these prefixes and only stop agent actions. A stop by a
 * person at global scope stops every paid AI call, chat answers included.
 */
const AUTOMATIC_PREFIXES = ["blast_radius:", "pilot_auto_pause:"];
export const MANUAL_STOP_REASON = "manual_stop";
const CACHE_MS = 5_000;

export function isAutomaticStop(reason: string | null | undefined): boolean {
  return AUTOMATIC_PREFIXES.some((prefix) => reason?.startsWith(prefix));
}

let cached: { stopped: boolean; until: number } | null = null;

export function resetAiStopCache(): void {
  cached = null;
}

/**
 * True when a person has stopped all AI. An unreadable switch counts as
 * stopped: callers fall back to the written guides, so failing closed is cheap.
 * Without a database (local demo) there is no switch to read.
 */
export async function isAllAiStopped(now = Date.now()): Promise<boolean> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY
  )
    return false;
  if (cached && cached.until > now) return cached.stopped;
  try {
    const result = await createAdminClient()
      .from("ai_kill_switches")
      .select("reason")
      .eq("scope", "global")
      .eq("enabled", true)
      .limit(1);
    if (result.error) throw result.error;
    const row = (result.data ?? [])[0] as { reason: string | null } | undefined;
    const stopped = Boolean(row) && !isAutomaticStop(row?.reason);
    cached = { stopped, until: now + CACHE_MS };
    return stopped;
  } catch (error) {
    console.error("AI stop switch could not be read; treating as stopped.", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return true;
  }
}
