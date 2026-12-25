import { describe, expect, test, vi } from "vitest";
import {
  attachmentScannerProblem,
  createScanner,
  isPublicScanServiceHost,
  NoScanner,
  PrivateHttpScanner,
  VirusTotalHashScanner,
} from "./scanner";

const hash = "a".repeat(64);
const meta = { sha256: hash, mime: "image/png" };
const stats = (value: Record<string, number>) =>
  new Response(
    JSON.stringify({ data: { attributes: { last_analysis_stats: value } } }),
    { status: 200 }
  );

describe("attachment scanners", () => {
  test("NoScanner records unscanned", async () => {
    await expect(
      new NoScanner().scan(new Uint8Array([1]), meta)
    ).resolves.toEqual({ verdict: "unscanned", engine: "none" });
  });

  test("hash lookup only issues GETs for digests", async () => {
    const fetchImpl = vi.fn(async () => stats({ malicious: 0 }));
    await expect(
      new VirusTotalHashScanner("key", fetchImpl as never).scan(
        new Uint8Array([1]),
        { ...meta, hashes: ["b".repeat(64)] }
      )
    ).resolves.toEqual({ verdict: "clean", engine: "virustotal-hash" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetchImpl.mock.calls as unknown as [
      string,
      RequestInit,
    ][]) {
      expect(url).toMatch(/\/api\/v3\/files\/[ab]{64}$/);
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
    }
  });

  test("maps malicious and suspicious results", async () => {
    await expect(
      new VirusTotalHashScanner("key", (async () =>
        stats({ malicious: 1 })) as never).scan(new Uint8Array([1]), meta)
    ).resolves.toMatchObject({ verdict: "infected" });
    await expect(
      new VirusTotalHashScanner("key", (async () =>
        stats({ suspicious: 1 })) as never).scan(new Uint8Array([1]), meta)
    ).resolves.toMatchObject({ verdict: "suspicious" });
  });

  test("unknown hash is clean without uploading", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    await expect(
      new VirusTotalHashScanner("key", fetchImpl as never).scan(
        new Uint8Array([1]),
        meta
      )
    ).resolves.toMatchObject({
      verdict: "clean",
      detail: "No match in the hash database.",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("lookup failures, bad digests and missing keys are errors", async () => {
    const down = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      new VirusTotalHashScanner("key", down as never).scan(
        new Uint8Array([1]),
        meta
      )
    ).resolves.toMatchObject({ verdict: "error" });
    const unused = vi.fn();
    await expect(
      new VirusTotalHashScanner("key", unused as never).scan(
        new Uint8Array([1]),
        { ...meta, sha256: "../upload" }
      )
    ).resolves.toMatchObject({ verdict: "error" });
    await expect(
      new VirusTotalHashScanner("", unused as never).scan(
        new Uint8Array([1]),
        meta
      )
    ).resolves.toMatchObject({ verdict: "error" });
    expect(unused).not.toHaveBeenCalled();
  });

  test("private scanner posts bytes to the configured host only", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ verdict: "infected", engine: "clamav" })
    );
    await expect(
      new PrivateHttpScanner(
        "https://scan.example.org/v1",
        "token",
        fetchImpl as never
      ).scan(new Uint8Array([1, 2]), meta)
    ).resolves.toEqual({ verdict: "infected", engine: "private:clamav" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://scan.example.org/v1",
      expect.objectContaining({ method: "POST", redirect: "error" })
    );
  });

  test("private scanner refuses public services and odd responses", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ verdict: "maybe" }));
    await expect(
      new PrivateHttpScanner(
        "https://www.virustotal.com/api/v3/files",
        "token",
        fetchImpl as never
      ).scan(new Uint8Array([1]), meta)
    ).resolves.toMatchObject({ verdict: "error" });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      new PrivateHttpScanner(
        "https://scan.example.org",
        "token",
        fetchImpl as never
      ).scan(new Uint8Array([1]), meta)
    ).resolves.toMatchObject({
      verdict: "error",
      detail: "Unexpected verdict.",
    });
    expect(isPublicScanServiceHost("sub.VirusTotal.com.")).toBe(true);
    expect(isPublicScanServiceHost("notvirustotal.com")).toBe(false);
  });

  test("attachmentScannerProblem accepts every working scanner", () => {
    expect(attachmentScannerProblem({ VIRUSTOTAL_API_KEY: "k" })).toBeNull();
    expect(
      attachmentScannerProblem({
        HELP_DESK_ATTACHMENT_SCANNER: "hash_lookup",
        VIRUSTOTAL_API_KEY: "k",
      })
    ).toBeNull();
    expect(
      attachmentScannerProblem({
        HELP_DESK_ATTACHMENT_SCANNER: "private",
        HELP_DESK_PRIVATE_SCANNER_URL: "https://scan.example.org",
        HELP_DESK_PRIVATE_SCANNER_TOKEN: "t",
      })
    ).toBeNull();
    expect(attachmentScannerProblem({})).not.toBeNull();
    expect(
      attachmentScannerProblem({ HELP_DESK_ATTACHMENT_SCANNER: "none" })
    ).not.toBeNull();
    expect(
      attachmentScannerProblem({
        HELP_DESK_ATTACHMENT_SCANNER: "private",
        HELP_DESK_PRIVATE_SCANNER_URL: "https://www.virustotal.com/x",
        HELP_DESK_PRIVATE_SCANNER_TOKEN: "t",
      })
    ).not.toBeNull();
  });

  test("createScanner selects adapters from env", () => {
    expect(createScanner({}).mode).toBe("none");
    expect(createScanner({ VIRUSTOTAL_API_KEY: "k" }).mode).toBe("hash_lookup");
    expect(
      createScanner({
        HELP_DESK_ATTACHMENT_SCANNER: "none",
        VIRUSTOTAL_API_KEY: "k",
      }).mode
    ).toBe("none");
    expect(
      createScanner({ HELP_DESK_ATTACHMENT_SCANNER: "private" }).mode
    ).toBe("private_full_file");
  });
});
