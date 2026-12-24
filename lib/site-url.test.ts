import { describe, expect, test, beforeEach } from "vitest";
import { getSiteUrl, isOwnUrl } from "./site-url";

describe("getSiteUrl", () => {
  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
  });

  test("prefers NEXT_PUBLIC_SITE_URL", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://example.com/";
    expect(getSiteUrl()).toBe("https://example.com");
  });

  test("adds https:// when the protocol is missing", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "support.example.com";
    expect(getSiteUrl()).toBe("https://support.example.com");
  });

  test("falls back to localhost with http", () => {
    expect(getSiteUrl()).toBe("http://localhost:3000");
  });

  test("keeps http for localhost values", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "localhost:3000";
    expect(getSiteUrl()).toBe("http://localhost:3000");
  });

  test("removes trailing slash", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://helpdesk-first.vercel.app/";
    expect(getSiteUrl()).toBe("https://helpdesk-first.vercel.app");
  });
});

test("own links are the current and the former address, nothing similar", () => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://support.example.com";
  expect(isOwnUrl("https://support.example.com/issues/x")).toBe(true);
  expect(isOwnUrl("https://helpdesk-first.vercel.app/issues/x")).toBe(true);
  expect(isOwnUrl("https://support.example.com.evil.test/x")).toBe(false);
  delete process.env.NEXT_PUBLIC_SITE_URL;
});
