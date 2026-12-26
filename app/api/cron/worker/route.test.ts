// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runs: vi.fn(),
  autonomy: vi.fn(),
  notifications: vi.fn(),
  dispatch: vi.fn(),
  deadline: vi.fn(),
  deadlineOn: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/autonomy/config", () => ({ isAutonomyEnabled: mocks.autonomy }));
vi.mock("@/lib/autonomy/orchestrator", () => ({
  processDueRuns: mocks.runs,
  reapExpiredLeases: vi.fn(),
}));
vi.mock("@/lib/device-agent/server/jobs", () => ({
  reclaimExpiredDeviceJobs: vi.fn(),
}));
vi.mock("@/lib/admin/flags", () => ({
  isNotificationsEnabled: mocks.notifications,
}));
vi.mock("@/lib/notifications/dispatch", () => ({
  dispatchPending: mocks.dispatch,
}));
vi.mock("@/lib/notifications/sla-scan", () => ({ scanSla: vi.fn() }));
vi.mock("@/lib/tickets/ai-deadline", () => ({
  handOffOverdueAiTickets: mocks.deadline,
  isAiTicketDeadlineEnabled: mocks.deadlineOn,
}));

import { GET } from "./route";

const call = (secret = "s3cret") =>
  GET(
    new Request("https://app.test/api/cron/worker", {
      headers: { authorization: `Bearer ${secret}` },
    })
  );

describe("every-minute worker", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    for (const on of [mocks.autonomy, mocks.notifications, mocks.deadlineOn])
      on.mockReturnValue(true);
    mocks.runs.mockResolvedValue({ processed: 1 });
    mocks.deadline.mockResolvedValue({ handedOff: 0, failed: 0 });
    mocks.dispatch.mockResolvedValue({ sent: 2 });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("refuses callers without the secret", async () => {
    expect((await call("wrong")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("")).status).toBe(401);
    expect(mocks.runs).not.toHaveBeenCalled();
  });

  test("runs only the parts that are switched on", async () => {
    mocks.autonomy.mockReturnValue(false);
    mocks.deadlineOn.mockReturnValue(false);
    const response = await call();
    expect(await response.json()).toEqual({
      runs: "off",
      aiTimeLimit: "off",
      notifications: { sent: 2 },
    });
  });

  test("a failing part is reported and the others still run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.runs.mockRejectedValue(new Error("down"));
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      runs: "failed",
      notifications: { sent: 2 },
    });
    expect(mocks.deadline).toHaveBeenCalledOnce();
  });
});
