export type ScanResult = {
  verdict: "clean" | "infected" | "suspicious" | "unscanned" | "error";
  engine: string;
  detail?: string;
};

export type ScanMeta = {
  sha256: string;
  mime: string;
  /** Extra hashes to look up, e.g. the file as uploaded before sanitizing. */
  hashes?: string[];
};

/**
 * `hash_lookup` adapters only ever send a SHA-256 digest to a public service.
 * `private_full_file` adapters send file bytes, but only to an owner-hosted
 * endpoint that is not a public scanning service.
 */
export type ScannerMode = "none" | "hash_lookup" | "private_full_file";

export interface ScannerProvider {
  readonly mode: ScannerMode;
  scan(bytes: Uint8Array, meta: ScanMeta): Promise<ScanResult>;
}

/** @deprecated Use `ScannerProvider`. */
export type AttachmentScanner = ScannerProvider;

type FetchLike = typeof fetch;
type Env = Record<string, string | undefined>;

const SHA256 = /^[a-f0-9]{64}$/;

/** Public multi-engine scanning services that keep or share submitted files. */
export const PUBLIC_SCAN_SERVICE_HOSTS = [
  "virustotal.com",
  "hybrid-analysis.com",
  "metadefender.com",
  "opswat.com",
  "abuse.ch",
  "any.run",
  "jotti.org",
  "filescan.io",
  "tria.ge",
  "hatching.io",
  "intezer.com",
  "joesandbox.com",
  "virscan.org",
  "kaspersky.com",
] as const;

export function isPublicScanServiceHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return PUBLIC_SCAN_SERVICE_HOSTS.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

export class NoScanner implements ScannerProvider {
  readonly mode = "none" as const;
  async scan(_bytes: Uint8Array, _meta: ScanMeta): Promise<ScanResult> {
    void _bytes;
    void _meta;
    return { verdict: "unscanned", engine: "none" };
  }
}

/** Always fails closed; used when a scanner is selected but misconfigured. */
export class MisconfiguredScanner implements ScannerProvider {
  constructor(
    readonly mode: ScannerMode,
    private readonly engine: string,
    private readonly reason: string
  ) {}
  async scan(): Promise<ScanResult> {
    return { verdict: "error", engine: this.engine, detail: this.reason };
  }
}

function analysisVerdict(stats: Record<string, number> = {}) {
  if ((stats.malicious ?? 0) > 0) return "infected" as const;
  if ((stats.suspicious ?? 0) > 0) return "suspicious" as const;
  return "clean" as const;
}

/**
 * Looks up SHA-256 digests in VirusTotal. File contents are never uploaded:
 * every request is a body-less GET whose only file-derived input is a digest.
 * A digest VirusTotal has never seen counts as clean (no known malware).
 */
export class VirusTotalHashScanner implements ScannerProvider {
  readonly mode = "hash_lookup" as const;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;

  constructor(
    apiKey = process.env.VIRUSTOTAL_API_KEY ?? "",
    fetchImpl: FetchLike = fetch
  ) {
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
  }

  async scan(_bytes: Uint8Array, meta: ScanMeta): Promise<ScanResult> {
    void _bytes;
    const engine = "virustotal-hash";
    if (!this.apiKey)
      return { verdict: "error", engine, detail: "Missing API key." };
    const hashes = [
      ...new Set([meta.sha256, ...(meta.hashes ?? [])].map((h) => h.trim())),
    ];
    if (!hashes.length || hashes.some((hash) => !SHA256.test(hash)))
      return { verdict: "error", engine, detail: "Invalid SHA-256 digest." };
    let verdict: ScanResult["verdict"] = "clean";
    let known = 0;
    try {
      for (const hash of hashes) {
        const response = await this.fetchImpl(
          `https://www.virustotal.com/api/v3/files/${hash}`,
          {
            method: "GET",
            headers: { "x-apikey": this.apiKey },
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          }
        );
        if (response.status === 404) continue;
        if (!response.ok)
          return {
            verdict: "error",
            engine,
            detail: `Lookup failed with ${response.status}.`,
          };
        const body = (await response.json()) as {
          data?: {
            attributes?: { last_analysis_stats?: Record<string, number> };
          };
        };
        if (!body.data?.attributes)
          return { verdict: "error", engine, detail: "Unexpected response." };
        known += 1;
        const found = analysisVerdict(body.data.attributes.last_analysis_stats);
        if (found === "infected") verdict = "infected";
        else if (found === "suspicious" && verdict === "clean")
          verdict = "suspicious";
      }
    } catch (error) {
      return {
        verdict: "error",
        engine,
        detail:
          error instanceof Error ? error.message : "Scanner request failed.",
      };
    }
    return known
      ? { verdict, engine }
      : { verdict, engine, detail: "No match in the hash database." };
  }
}

/** Parses an owner-hosted scanner URL; returns an error string if unsafe. */
export function privateScannerUrlProblem(
  raw: string | undefined
): string | null {
  if (!raw) return "HELP_DESK_PRIVATE_SCANNER_URL is not set.";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "HELP_DESK_PRIVATE_SCANNER_URL is not a valid URL.";
  }
  if (url.protocol !== "https:")
    return "HELP_DESK_PRIVATE_SCANNER_URL must use https.";
  if (url.username || url.password)
    return "HELP_DESK_PRIVATE_SCANNER_URL must not embed credentials.";
  if (isPublicScanServiceHost(url.hostname))
    return "HELP_DESK_PRIVATE_SCANNER_URL points at a public scanning service.";
  return null;
}

/**
 * Sends the sanitized file to an owner-hosted scanner (for example ClamAV
 * behind an HTTPS endpoint). Expects `{ verdict, engine?, detail? }` back.
 */
export class PrivateHttpScanner implements ScannerProvider {
  readonly mode = "private_full_file" as const;
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly problem: string | null;

  constructor(url: string, token: string, fetchImpl: FetchLike = fetch) {
    this.url = url;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.problem = privateScannerUrlProblem(url);
  }

  async scan(bytes: Uint8Array, meta: ScanMeta): Promise<ScanResult> {
    const engine = "private";
    if (this.problem) return { verdict: "error", engine, detail: this.problem };
    if (!this.token)
      return {
        verdict: "error",
        engine,
        detail: "HELP_DESK_PRIVATE_SCANNER_TOKEN is not set.",
      };
    try {
      const response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/octet-stream",
          "x-content-sha256": meta.sha256,
          "x-content-type": meta.mime,
        },
        body: bytes.slice().buffer as ArrayBuffer,
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok)
        return {
          verdict: "error",
          engine,
          detail: `Scanner returned ${response.status}.`,
        };
      const body = (await response.json()) as {
        verdict?: unknown;
        engine?: unknown;
        detail?: unknown;
      };
      const verdict =
        body.verdict === "clean" ||
        body.verdict === "infected" ||
        body.verdict === "suspicious"
          ? body.verdict
          : null;
      if (!verdict)
        return { verdict: "error", engine, detail: "Unexpected verdict." };
      return {
        verdict,
        engine:
          typeof body.engine === "string" && body.engine
            ? `private:${body.engine.slice(0, 40)}`
            : engine,
        ...(typeof body.detail === "string"
          ? { detail: body.detail.slice(0, 500) }
          : {}),
      };
    } catch (error) {
      return {
        verdict: "error",
        engine,
        detail:
          error instanceof Error ? error.message : "Scanner request failed.",
      };
    }
  }
}

/** Why the configured scanner can't produce a clean verdict, or null when it can. */
export function attachmentScannerProblem(
  env: Env = process.env
): string | null {
  const choice = (env.HELP_DESK_ATTACHMENT_SCANNER ?? "").trim().toLowerCase();
  if (["", "hash_lookup", "virustotal"].includes(choice))
    return env.VIRUSTOTAL_API_KEY
      ? null
      : "HELP_DESK_ATTACHMENT_SCANNER must be hash_lookup (with VIRUSTOTAL_API_KEY) or private";
  if (choice === "private")
    return (
      privateScannerUrlProblem(env.HELP_DESK_PRIVATE_SCANNER_URL ?? "") ??
      (env.HELP_DESK_PRIVATE_SCANNER_TOKEN
        ? null
        : "HELP_DESK_PRIVATE_SCANNER_TOKEN is not set.")
    );
  return "HELP_DESK_ATTACHMENT_SCANNER must be hash_lookup (with VIRUSTOTAL_API_KEY) or private";
}

/**
 * `HELP_DESK_ATTACHMENT_SCANNER`:
 * - unset: hash lookup when `VIRUSTOTAL_API_KEY` is set, otherwise none;
 * - `hash_lookup` / `virustotal`: VirusTotal hash lookup only;
 * - `private`: owner-hosted full-file scanner;
 * - `none`: no scanning (nothing becomes downloadable without staff review).
 */
export function createScanner(
  env: Env = process.env,
  fetchImpl: FetchLike = fetch
): ScannerProvider {
  const choice = (env.HELP_DESK_ATTACHMENT_SCANNER ?? "").trim().toLowerCase();
  if (choice === "" && !env.VIRUSTOTAL_API_KEY) return new NoScanner();
  if (choice === "none") return new NoScanner();
  if (choice === "" || choice === "hash_lookup" || choice === "virustotal") {
    return new VirusTotalHashScanner(env.VIRUSTOTAL_API_KEY ?? "", fetchImpl);
  }
  if (choice === "private") {
    return new PrivateHttpScanner(
      env.HELP_DESK_PRIVATE_SCANNER_URL ?? "",
      env.HELP_DESK_PRIVATE_SCANNER_TOKEN ?? "",
      fetchImpl
    );
  }
  return new MisconfiguredScanner(
    "none",
    "unknown",
    "Unknown HELP_DESK_ATTACHMENT_SCANNER value."
  );
}

/** True when an adapter that can return `clean` is selected. */
export function scannerConfigured(env: Env = process.env): boolean {
  return createScanner(env).mode !== "none";
}
