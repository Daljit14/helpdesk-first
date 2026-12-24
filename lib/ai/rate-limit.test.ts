import { describe, expect, test, vi } from "vitest";
import {
  checkRateLimit,
  createRateLimiter,
  getClientIp,
  getRateLimiter,
  getRateLimiterKind,
  MemoryRateLimiter,
} from "./rate-limit";

describe("MemoryRateLimiter", () => {
  test("allows requests under the limit", async () => {
    const limiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 3 });
    expect(await limiter.check("a")).toEqual({ allowed: true });
    expect(await limiter.check("a")).toEqual({ allowed: true });
    expect(await limiter.check("a")).toEqual({ allowed: true });
  });

  test("blocks requests over the limit", async () => {
    const limiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 2 });
    expect((await limiter.check("b")).allowed).toBe(true);
    expect((await limiter.check("b")).allowed).toBe(true);
    const result = await limiter.check("b");
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/too many requests/i);
    expect(result.retryAfter).toBeGreaterThan(0);
  });

  test("tracks identifiers separately", async () => {
    const limiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 1 });
    expect((await limiter.check("c")).allowed).toBe(true);
    expect((await limiter.check("d")).allowed).toBe(true);
  });
});

describe("checkRateLimit", () => {
  test("returns allowed false with no limiter configured", async () => {
    const request = new Request("http://localhost/api/ai/intake");
    const result = await checkRateLimit(request, null);
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/rate limiting.*not configured/i);
  });
});

describe("createRateLimiter", () => {
  test("falls back to memory when Upstash is unavailable", () => {
    vi.stubEnv("HELP_DESK_AI_RATE_LIMIT_PROVIDER", "memory");
    const limiter = createRateLimiter(
      { windowMs: 60_000, maxRequests: 2 },
      "test"
    );
    expect(limiter).toBeInstanceOf(MemoryRateLimiter);
    vi.unstubAllEnvs();
  });
});

describe("UpstashRateLimiter configuration", () => {
  test("requires Upstash environment variables", () => {
    vi.stubEnv("HELP_DESK_AI_RATE_LIMIT_PROVIDER", "upstash");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");

    expect(getRateLimiterKind()).toBe("upstash");
    expect(() => getRateLimiter()).toThrow(/UPSTASH_REDIS_REST_URL/);

    vi.unstubAllEnvs();
  });
});

describe("getClientIp", () => {
  const ip = (forwarded: string) =>
    getClientIp(
      new Request("https://example.com", {
        headers: { "x-forwarded-for": forwarded },
      })
    );

  test("on Amplify, ignores addresses the client sent", () => {
    vi.stubEnv("AMPLIFY_DEPLOYMENT_ID", "d-1");
    const platform = "203.0.113.9, 10.0.0.1, 10.0.0.2, 10.0.0.3";
    expect(ip(platform)).toBe("203.0.113.9");
    expect(ip(`1.2.3.4, 5.6.7.8, ${platform}`)).toBe("203.0.113.9");
    expect(ip("1.2.3.4")).toBe("unknown");
    vi.unstubAllEnvs();
  });

  test("elsewhere, uses the first entry", () => {
    expect(ip("203.0.113.9, 10.0.0.1")).toBe("203.0.113.9");
  });
});
