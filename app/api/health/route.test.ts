// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";

const createAdminClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));

import { GET } from "./route";

const database = (result: () => Promise<{ error: unknown }>) => ({
  from: () => ({
    select: () => ({ limit: () => ({ abortSignal: result }) }),
  }),
});

describe("health check", () => {
  afterEach(() => vi.restoreAllMocks());

  test("is healthy when the database answers", async () => {
    createAdminClient.mockReturnValue(
      database(() => Promise.resolve({ error: null }))
    );
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test.each([
    ["errors", () => Promise.resolve({ error: { message: "secret detail" } })],
    ["times out", () => Promise.reject(new Error("secret detail"))],
  ])("reports 503 without details when it %s", async (_, result) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    createAdminClient.mockReturnValue(database(result));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false });
  });
});
