// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { seal, unseal } from "./sealed";

beforeEach(() => vi.stubEnv("HELP_DESK_AUTH_SECRET", "s".repeat(32)));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("opens only what it sealed, for the same purpose, before it expires", () => {
  vi.useFakeTimers();
  const value = seal("session", { id: 1 }, 60);
  expect(unseal("session", value)).toEqual({ id: 1 });
  expect(unseal("pending", value)).toBeNull();
  const [body, mac] = value.split(".");
  const forged = Buffer.from(
    JSON.stringify({ p: { id: 2 }, e: Date.now() + 60_000 })
  ).toString("base64url");
  expect(unseal("session", `${forged}.${mac}`)).toBeNull();
  expect(unseal("session", body)).toBeNull();
  vi.advanceTimersByTime(61_000);
  expect(unseal("session", value)).toBeNull();
});

test("refuses to run with a missing or short secret", () => {
  vi.stubEnv("HELP_DESK_AUTH_SECRET", "short");
  expect(() => seal("session", {}, 60)).toThrow("HELP_DESK_AUTH_SECRET");
});
