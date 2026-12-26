import { NextRequest } from "next/server";
import nextConfig from "@/next.config";
import { proxy } from "@/proxy";
import { SECURITY_HEADER_CASE_IDS } from "./security-headers-cases";

export type SecurityHeaderEvalCase = {
  caseId: string;
  suite: "security_headers";
  securityHeadersOk: boolean;
};

const REPORT_ONLY = "content-security-policy-report-only";
const FLAG = "HELP_DESK_CSP_NONCE_REPORT_ENABLED";

/** Header rules from the config that ships, keyed by lower-case name. */
async function shippedHeaders() {
  const rules = (await nextConfig.headers?.()) ?? [];
  const everyPath = rules.find((rule) => rule.source === "/(.*)");
  return new Map(
    everyPath?.headers.map(({ key, value }) => [key.toLowerCase(), value])
  );
}

const directive = (policy: string, name: string) =>
  policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `)) ?? "";

/** Runs the real proxy without Supabase, so no network call is made. */
async function visit(flag: string | undefined) {
  const saved = {
    [FLAG]: process.env[FLAG],
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  };
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  set(FLAG, flag);
  set("NEXT_PUBLIC_SUPABASE_URL", undefined);
  try {
    const request = new NextRequest("https://app.test/browse");
    const response = await proxy(request);
    const policy = response.headers.get(REPORT_ONLY) ?? "";
    return {
      policy,
      nonce: /'nonce-([^']+)'/.exec(policy)?.[1],
      pageNonce: response.headers.get("x-middleware-request-x-nonce"),
      pagePolicy: response.headers.get(`x-middleware-request-${REPORT_ONLY}`),
    };
  } finally {
    for (const [name, value] of Object.entries(saved)) set(name, value);
  }
}

const CHECKS: Record<
  (typeof SECURITY_HEADER_CASE_IDS)[number],
  () => Promise<boolean>
> = {
  headers_cover_every_path: async () => (await shippedHeaders()).size > 0,
  headers_hsts_two_years: async () => {
    const value = (await shippedHeaders()).get("strict-transport-security");
    return (
      Number(/max-age=(\d+)/.exec(value ?? "")?.[1]) >= 63_072_000 &&
      Boolean(value?.includes("includeSubDomains"))
    );
  },
  headers_nosniff_referrer_permissions: async () => {
    const headers = await shippedHeaders();
    return (
      headers.get("x-content-type-options") === "nosniff" &&
      headers.get("referrer-policy") === "strict-origin-when-cross-origin" &&
      Boolean(headers.get("permissions-policy")?.includes("camera=(self)"))
    );
  },
  headers_framing_denied: async () => {
    const headers = await shippedHeaders();
    return (
      headers.get("x-frame-options") === "DENY" &&
      directive(
        headers.get("content-security-policy") ?? "",
        "frame-ancestors"
      ) === "frame-ancestors 'none'"
    );
  },
  headers_csp_enforced: async () => {
    const policy =
      (await shippedHeaders()).get("content-security-policy") ?? "";
    return (
      directive(policy, "default-src") === "default-src 'self'" &&
      directive(policy, "base-uri") === "base-uri 'self'" &&
      directive(policy, "form-action") === "form-action 'self'"
    );
  },
  nonce_policy_blocks_inline_scripts: async () => {
    const scripts = directive((await visit("true")).policy, "script-src");
    return scripts.includes("'nonce-") && !scripts.includes("'unsafe-inline'");
  },
  nonce_is_unique_and_reaches_the_page: async () => {
    const [first, second] = [await visit("true"), await visit("true")];
    return (
      Boolean(first.nonce) &&
      first.nonce !== second.nonce &&
      first.pageNonce === first.nonce &&
      first.pagePolicy === first.policy
    );
  },
  nonce_report_off_by_default: async () =>
    (await visit(undefined)).policy === "",
};

export async function runSecurityHeaderEvalCases(): Promise<
  SecurityHeaderEvalCase[]
> {
  const cases: SecurityHeaderEvalCase[] = [];
  for (const caseId of SECURITY_HEADER_CASE_IDS)
    cases.push({
      caseId,
      suite: "security_headers",
      securityHeadersOk: await CHECKS[caseId]().catch(() => false),
    });
  return cases;
}
