// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";
import { POST } from "./route";

const send = (body: string, ip = "203.0.113.1") =>
  POST(
    new Request("https://app.test/api/csp-report", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body,
    })
  );

describe("CSP report endpoint", () => {
  afterEach(() => vi.restoreAllMocks());

  test("logs a report without paths, queries or ids", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await send(
      JSON.stringify({
        "csp-report": {
          "effective-directive": "script-src-elem",
          "blocked-uri": "https://evil.test/x.js?token=secret",
          "document-uri": "https://app.test/tickets/1234?code=secret",
        },
      })
    );
    expect(response.status).toBe(204);
    expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
      event: "csp_violation",
      directive: "script-src-elem",
      blocked: "https://evil.test",
      page: "/tickets",
    });
  });

  test("rejects junk and oversized bodies without logging", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await send("not json")).status).toBe(400);
    expect((await send("null")).status).toBe(400);
    expect((await send("x".repeat(20_000))).status).toBe(413);
    expect(warn).not.toHaveBeenCalled();
  });

  test("limits each client", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++)
      last = (await send("null", "203.0.113.9")).status;
    expect(last).toBe(429);
  });
});
