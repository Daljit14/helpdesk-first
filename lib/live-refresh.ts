"use client";

import { useEffect, useEffectEvent } from "react";

/** How soon another person's change shows up. */
export const LIVE_REFRESH_MS = 10_000;

/**
 * Calls `refresh` every few seconds while the tab is visible, and at once when
 * it becomes visible again. Never overlaps, and stops in background tabs so an
 * idle database can sleep.
 */
export function useLiveRefresh(refresh: () => Promise<void>): void {
  const run = useEffectEvent(refresh);
  useEffect(() => {
    let busy = false;
    let stopped = false;
    const tick = async () => {
      if (busy || stopped || document.visibilityState !== "visible") return;
      busy = true;
      try {
        await run();
      } catch {
        // Offline or redeploying: the next tick tries again.
      } finally {
        busy = false;
      }
    };
    const timer = window.setInterval(() => void tick(), LIVE_REFRESH_MS);
    const onVisible = () => void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
