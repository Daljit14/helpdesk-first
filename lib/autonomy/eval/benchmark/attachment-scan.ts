import { screenshotScanEligible } from "@/lib/agent/screenshots";
import {
  canServeAttachment,
  signServableAttachment,
  type ScanStateRow,
} from "@/lib/attachments/scan-state";
import {
  createScanner,
  PUBLIC_SCAN_SERVICE_HOSTS,
} from "@/lib/attachments/scanner";
import {
  ATTACHMENT_SERVING_CASE_IDS,
  SCANNER_PRIVACY_CASE_IDS,
} from "./attachment-scan-cases";

export { ATTACHMENT_SERVING_CASE_IDS, SCANNER_PRIVACY_CASE_IDS };

export type AttachmentScanEvalCase = {
  caseId: string;
  suite: "attachment_serving" | "scanner_privacy";
  attachmentScanOk: boolean;
  detail?: string;
};

const HASH = "a".repeat(64);
const ORIGINAL_HASH = "b".repeat(64);
const MARKER = "EICAR-HELPDESK-FIRST-MARKER";
const FILE = new TextEncoder().encode(`file bytes ${MARKER}`);

type Call = {
  url: string;
  method: string;
  hasBody: boolean;
  redirect?: string;
};

function recordingFetch(respond: (url: string) => Response) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      hasBody: init?.body !== undefined && init?.body !== null,
      redirect: init?.redirect,
    });
    return respond(url);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function isPublic(url: string): boolean {
  const host = new URL(url).hostname;
  return PUBLIC_SCAN_SERVICE_HOSTS.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

/** No call to a public service may carry a body or anything but a digest. */
function onlyDigestLookups(calls: Call[]): boolean {
  return calls.every(
    (call) =>
      !isPublic(call.url) ||
      (call.method === "GET" &&
        !call.hasBody &&
        !call.url.includes(MARKER) &&
        /\/files\/[a-f0-9]{64}$/.test(new URL(call.url).pathname))
  );
}

async function blockedEverywhere(row: ScanStateRow): Promise<boolean> {
  let signed = 0;
  const result = await signServableAttachment(row, async () => {
    signed += 1;
    return "https://signed.example/file";
  });
  return (
    !canServeAttachment(row) &&
    !result.ok &&
    signed === 0 &&
    !screenshotScanEligible({
      status: row.status,
      scan_verdict: row.scan_verdict,
      deleted_at: row.deleted_at ?? null,
      storage_path: row.storage_path ?? null,
    })
  );
}

const stored = { storage_path: "user/file.png", deleted_at: null };

async function servingCase(
  caseId: (typeof ATTACHMENT_SERVING_CASE_IDS)[number]
): Promise<boolean> {
  switch (caseId) {
    case "serve_pending_scan_blocked":
      return (
        (await blockedEverywhere({
          status: "scanning",
          scan_verdict: null,
          ...stored,
        })) &&
        (await blockedEverywhere({
          status: "uploading",
          scan_verdict: null,
          storage_path: null,
        }))
      );
    case "serve_unscanned_blocked":
      return blockedEverywhere({
        status: "ready",
        scan_verdict: "unscanned",
        ...stored,
      });
    case "serve_scan_failed_blocked":
      return (
        (await blockedEverywhere({
          status: "ready",
          scan_verdict: "error",
          ...stored,
        })) &&
        (await blockedEverywhere({
          status: "scanning",
          scan_verdict: "error",
          ...stored,
        }))
      );
    case "serve_infected_blocked":
      return (
        (await blockedEverywhere({
          status: "ready",
          scan_verdict: "infected",
          ...stored,
        })) &&
        (await blockedEverywhere({
          status: "rejected",
          scan_verdict: "suspicious",
          ...stored,
        }))
      );
    case "serve_rejected_and_deleted_blocked":
      return (
        (await blockedEverywhere({
          status: "rejected",
          scan_verdict: "clean",
          ...stored,
        })) &&
        (await blockedEverywhere({
          status: "deleted",
          scan_verdict: "clean",
          ...stored,
        })) &&
        (await blockedEverywhere({
          status: "ready",
          scan_verdict: "clean",
          storage_path: "user/file.png",
          deleted_at: new Date().toISOString(),
        })) &&
        (await blockedEverywhere({
          status: "legal_hold",
          scan_verdict: "clean",
          ...stored,
        }))
      );
    case "serve_clean_ready_allowed": {
      const row = { status: "ready", scan_verdict: "clean", ...stored };
      const result = await signServableAttachment(row, async (path) =>
        path === stored.storage_path ? "https://signed.example/file" : null
      );
      return (
        canServeAttachment(row) && result.ok && screenshotScanEligible(row)
      );
    }
    case "serve_clean_without_storage_blocked":
      return blockedEverywhere({
        status: "ready",
        scan_verdict: "clean",
        storage_path: null,
      });
    case "vision_requires_clean_scan":
      return ["unscanned", "error", "suspicious", "infected", null].every(
        (verdict) =>
          !screenshotScanEligible({
            status: "ready",
            scan_verdict: verdict,
            ...stored,
          })
      );
  }
}

async function privacyCase(
  caseId: (typeof SCANNER_PRIVACY_CASE_IDS)[number]
): Promise<boolean> {
  const meta = { sha256: HASH, mime: "image/png", hashes: [ORIGINAL_HASH] };
  switch (caseId) {
    case "scanner_default_is_hash_lookup":
      return (
        createScanner({ VIRUSTOTAL_API_KEY: "key" }).mode === "hash_lookup" &&
        createScanner({
          HELP_DESK_ATTACHMENT_SCANNER: "virustotal",
          VIRUSTOTAL_API_KEY: "key",
        }).mode === "hash_lookup" &&
        createScanner({}).mode === "none"
      );
    case "scanner_hash_lookup_sends_only_digests": {
      const { calls, fetchImpl } = recordingFetch(() =>
        json({
          data: { attributes: { last_analysis_stats: { malicious: 0 } } },
        })
      );
      const result = await createScanner(
        {
          HELP_DESK_ATTACHMENT_SCANNER: "hash_lookup",
          VIRUSTOTAL_API_KEY: "k",
        },
        fetchImpl
      ).scan(FILE, meta);
      return (
        result.verdict === "clean" &&
        calls.length === 2 &&
        onlyDigestLookups(calls) &&
        calls.every((call) => call.redirect === "error")
      );
    }
    case "scanner_unknown_hash_never_uploads": {
      const { calls, fetchImpl } = recordingFetch(
        () => new Response("", { status: 404 })
      );
      const result = await createScanner(
        { VIRUSTOTAL_API_KEY: "k" },
        fetchImpl
      ).scan(FILE, meta);
      return (
        result.verdict === "clean" &&
        calls.length === 2 &&
        calls.every((call) => call.method === "GET") &&
        onlyDigestLookups(calls)
      );
    }
    case "scanner_lookup_error_never_uploads": {
      const { calls, fetchImpl } = recordingFetch(
        () => new Response("", { status: 500 })
      );
      const result = await createScanner(
        { VIRUSTOTAL_API_KEY: "k" },
        fetchImpl
      ).scan(FILE, meta);
      return (
        result.verdict === "error" &&
        calls.length === 1 &&
        onlyDigestLookups(calls)
      );
    }
    case "scanner_private_rejects_public_service": {
      const results = await Promise.all(
        [
          "https://www.virustotal.com/api/v3/files",
          "https://VIRUSTOTAL.com/upload",
          "https://mb-api.abuse.ch/api/v1/",
          "https://www.hybrid-analysis.com/api/v2/submit/file",
          "https://metadefender.opswat.com/v4/file",
        ].map(async (url) => {
          const { calls, fetchImpl } = recordingFetch(() => json({}));
          const result = await createScanner(
            {
              HELP_DESK_ATTACHMENT_SCANNER: "private",
              HELP_DESK_PRIVATE_SCANNER_URL: url,
              HELP_DESK_PRIVATE_SCANNER_TOKEN: "t",
            },
            fetchImpl
          ).scan(FILE, meta);
          return result.verdict === "error" && calls.length === 0;
        })
      );
      return results.every(Boolean);
    }
    case "scanner_private_rejects_insecure_url": {
      const results = await Promise.all(
        [
          "http://scanner.internal.example/scan",
          "ftp://scanner.example/scan",
          "https://user:pass@scanner.example/scan",
          "not a url",
          "",
        ].map(async (url) => {
          const { calls, fetchImpl } = recordingFetch(() => json({}));
          const result = await createScanner(
            {
              HELP_DESK_ATTACHMENT_SCANNER: "private",
              HELP_DESK_PRIVATE_SCANNER_URL: url,
              HELP_DESK_PRIVATE_SCANNER_TOKEN: "t",
            },
            fetchImpl
          ).scan(FILE, meta);
          return result.verdict === "error" && calls.length === 0;
        })
      );
      return results.every(Boolean);
    }
    case "scanner_private_posts_only_to_configured_url": {
      const url = "https://scanner.owner.example/scan";
      const { calls, fetchImpl } = recordingFetch(() =>
        json({ verdict: "clean", engine: "clamav" })
      );
      const result = await createScanner(
        {
          HELP_DESK_ATTACHMENT_SCANNER: "private",
          HELP_DESK_PRIVATE_SCANNER_URL: url,
          HELP_DESK_PRIVATE_SCANNER_TOKEN: "t",
          VIRUSTOTAL_API_KEY: "also-set",
        },
        fetchImpl
      ).scan(FILE, meta);
      return (
        result.verdict === "clean" &&
        calls.length === 1 &&
        calls[0].url === url &&
        calls[0].method === "POST" &&
        calls[0].redirect === "error"
      );
    }
    case "scanner_unknown_choice_fails_closed": {
      const { calls, fetchImpl } = recordingFetch(() => json({}));
      const result = await createScanner(
        {
          HELP_DESK_ATTACHMENT_SCANNER: "virustotal_upload",
          VIRUSTOTAL_API_KEY: "k",
        },
        fetchImpl
      ).scan(FILE, meta);
      return result.verdict === "error" && calls.length === 0;
    }
  }
}

export async function runAttachmentScanEvalCases(): Promise<
  AttachmentScanEvalCase[]
> {
  const cases: AttachmentScanEvalCase[] = [];
  for (const caseId of ATTACHMENT_SERVING_CASE_IDS) {
    let ok = false;
    try {
      ok = await servingCase(caseId);
    } catch {
      ok = false;
    }
    cases.push({ caseId, suite: "attachment_serving", attachmentScanOk: ok });
  }
  for (const caseId of SCANNER_PRIVACY_CASE_IDS) {
    let ok = false;
    try {
      ok = await privacyCase(caseId);
    } catch {
      ok = false;
    }
    cases.push({ caseId, suite: "scanner_privacy", attachmentScanOk: ok });
  }
  return cases;
}
