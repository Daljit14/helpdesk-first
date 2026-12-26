import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ result: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = {};
    for (const key of ["from", "select", "eq"]) chain[key] = () => chain;
    chain.limit = mocks.result;
    return chain;
  },
}));

import { checkAndConsumeDailyBudget } from "./budget";
import { isAllAiStopped, resetAiStopCache } from "./stop";

beforeEach(() => {
  resetAiStopCache();
  mocks.result.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test");
  vi.stubEnv("HELP_DESK_AI_DAILY_CALL_BUDGET", "0");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("stop all AI", () => {
  test.each([
    [[], false],
    [[{ reason: "manual_stop" }], true],
    [[{ reason: "pilot stopped by hand" }], true],
    [[{ reason: null }], true],
    [[{ reason: "blast_radius:velocity" }], false],
  ])("switch rows %j -> stopped %s", async (data, stopped) => {
    mocks.result.mockResolvedValue({ data, error: null });
    expect(await isAllAiStopped()).toBe(stopped);
  });

  test("blocks every paid call even when the budget is unlimited", async () => {
    mocks.result.mockResolvedValue({
      data: [{ reason: "manual_stop" }],
      error: null,
    });
    expect(await checkAndConsumeDailyBudget()).toBe(false);
  });

  test("an unreadable switch counts as stopped and isn't remembered", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.result.mockResolvedValueOnce({ data: null, error: new Error("x") });
    expect(await isAllAiStopped()).toBe(true);
    mocks.result.mockResolvedValueOnce({ data: [], error: null });
    expect(await isAllAiStopped()).toBe(false);
  });

  test("a stop takes effect within five seconds", async () => {
    mocks.result.mockResolvedValueOnce({ data: [], error: null });
    expect(await isAllAiStopped(1_000)).toBe(false);
    mocks.result.mockResolvedValue({
      data: [{ reason: "manual_stop" }],
      error: null,
    });
    expect(await isAllAiStopped(6_001)).toBe(true);
  });

  test("does nothing without a database", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await isAllAiStopped()).toBe(false);
    expect(mocks.result).not.toHaveBeenCalled();
  });
});
