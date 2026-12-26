import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  audit: vi.fn(),
  state: vi.fn(),
  set: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/admin/auth", () => ({
  getAdminSession: mocks.session,
  recordAudit: mocks.audit,
}));
vi.mock("@/lib/admin/ai-stop", () => ({ getAiStopState: mocks.state }));
vi.mock("@/lib/autonomy/kill-switches", () => ({ setKillSwitch: mocks.set }));

import { resumeAiAction, stopAiAction } from "./admin-ai-stop";

const agent = {
  userId: "user-1",
  organizationId: "org-1",
  role: "support_agent",
  isPlatformAdmin: false,
};
const orgAdmin = { ...agent, role: "org_admin" };
const platformAdmin = { ...orgAdmin, isPlatformAdmin: true };
const running = { everywhere: null, organization: null, readFailed: false };
const manual = { automatic: false, setAt: "2026-12-26T00:00:00Z" };
const automatic = { ...manual, automatic: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(agent);
  mocks.state.mockResolvedValue(running);
  mocks.set.mockResolvedValue({ ok: true });
});

describe("stop AI", () => {
  test("needs a signed-in staff member", async () => {
    mocks.session.mockResolvedValue(null);
    expect(await stopAiAction("organization")).toHaveProperty("error");
    expect(await resumeAiAction("organization")).toHaveProperty("error");
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test("any staff member stops only their own organization", async () => {
    expect(await stopAiAction("organization")).toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scope: "organization",
        scopeId: "org-1",
        organizationId: "org-1",
        enabled: true,
        reason: "manual_stop",
        setBy: "user-1",
      })
    );
    expect(mocks.audit).toHaveBeenCalledWith(agent, "ai.stop", "organization");
  });

  test("only a platform admin stops or starts AI everywhere", async () => {
    mocks.session.mockResolvedValue(orgAdmin);
    expect(await stopAiAction("global")).toHaveProperty("error");
    expect(await resumeAiAction("global")).toHaveProperty("error");
    expect(mocks.set).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue(platformAdmin);
    expect(await stopAiAction("global")).toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scope: "global",
        scopeId: null,
        organizationId: null,
      })
    );
  });

  test("stops everywhere even when a safety limit already tripped", async () => {
    mocks.session.mockResolvedValue(platformAdmin);
    mocks.state.mockResolvedValue({ ...running, everywhere: automatic });
    expect(await stopAiAction("global")).toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalled();
  });

  test("still stops when the current state can't be read", async () => {
    mocks.state.mockResolvedValue({ ...running, readFailed: true });
    expect(await stopAiAction("organization")).toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalled();
  });

  test("says so plainly when the stop did not work", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.set.mockResolvedValue({ ok: false, error: "offline" });
    expect(await stopAiAction("organization")).toEqual({
      error: expect.stringContaining("NOT stopped"),
    });
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  test("a support agent can't start AI again", async () => {
    mocks.state.mockResolvedValue({ ...running, organization: manual });
    expect(await resumeAiAction("organization")).toHaveProperty("error");
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test("an admin starts AI again after a person's stop", async () => {
    mocks.session.mockResolvedValue(orgAdmin);
    mocks.state.mockResolvedValue({ ...running, organization: manual });
    expect(await resumeAiAction("organization")).toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: false })
    );
  });

  test("never clears or overwrites an automatic pause", async () => {
    mocks.session.mockResolvedValue(orgAdmin);
    mocks.state.mockResolvedValue({ ...running, organization: automatic });
    expect(await resumeAiAction("organization")).toHaveProperty("error");
    expect(await stopAiAction("organization")).toEqual({ success: true });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  test("rejects unknown scopes", async () => {
    mocks.session.mockResolvedValue(platformAdmin);
    expect(await stopAiAction("capability")).toHaveProperty("error");
  });
});
