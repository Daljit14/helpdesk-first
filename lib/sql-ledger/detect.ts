import type { FileManifest } from "./probes";

export type FileStatus = "applied" | "partial" | "not_applied" | "undetectable";

export type ProbeRow = { file: string; key: string; ok: boolean };

export type FileResult = {
  file: string;
  status: FileStatus;
  probes: number;
  passing: number;
  missing: string[];
};

/**
 * One read-only SELECT over the system catalogs. Each row is
 * (file, key, ok). No table data is read.
 */
export function buildDetectionQuery(manifests: FileManifest[]): string {
  const rows = manifests.flatMap((manifest) =>
    manifest.probes.map(
      (entry) =>
        `select ${quote(manifest.file)} as file, ${quote(entry.key)} as key, (${entry.sql}) as ok`
    )
  );
  if (rows.length === 0)
    return "select null::text as file, null::text as key, null::boolean as ok where false";
  return rows.join("\nunion all\n");
}

/**
 * One-row, read-only check that a single file is applied:
 * (file, applied, missing, missing_keys). Used per file by the
 * production SQL runbook.
 */
export function buildVerificationQuery(
  manifests: FileManifest[],
  file: string
): string {
  const manifest = manifests.find((entry) => entry.file === file);
  if (!manifest) throw new Error(`${file} is not in the SQL apply order.`);
  return [
    `select ${quote(file)} as file, coalesce(bool_and(ok), false) as applied,`,
    "  (count(*) filter (where not ok))::int as missing,",
    "  string_agg(key, ', ') filter (where not ok) as missing_keys",
    `from (${buildDetectionQuery([manifest])}) as probes`,
  ].join("\n");
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function evaluateLedger(
  manifests: FileManifest[],
  rows: ProbeRow[]
): FileResult[] {
  const ok = new Map(
    rows.map((row) => [`${row.file}\u0000${row.key}`, row.ok])
  );
  return manifests.map((manifest) => {
    const checks = manifest.probes.map((entry) => ({
      entry,
      ok: ok.get(`${manifest.file}\u0000${entry.key}`) === true,
    }));
    const passing = checks.filter((check) => check.ok).length;
    const missing = checks
      .filter((check) => !check.ok)
      .map((check) => check.entry.key);
    let status: FileStatus;
    // A file with no objects of its own (its effect was folded into an
    // earlier file) counts as applied only when all of its objects exist.
    if (checks.length === 0) status = "undetectable";
    else if (passing === checks.length) status = "applied";
    else if (checks.some((check) => check.ok && check.entry.own))
      status = "partial";
    else status = "not_applied";
    return {
      file: manifest.file,
      status,
      probes: checks.length,
      passing,
      missing,
    };
  });
}

const WRITE_KEYWORDS =
  /\b(insert|update|delete|merge|alter|drop|create|grant|revoke|truncate|copy|call|do|perform|execute|set|begin|commit|rollback|vacuum|lock|listen|notify)\b/i;

/** Throws unless the query is a plain SELECT with no write keywords outside string literals. */
export function assertReadOnlyQuery(query: string): void {
  const code = query.replace(/'(?:[^']|'')*'/g, "''");
  if (!/^\s*select\b/i.test(code) || code.includes(";"))
    throw new Error("Detection query must be a single SELECT statement.");
  const match = WRITE_KEYWORDS.exec(code);
  if (match)
    throw new Error(`Detection query contains a write keyword: ${match[1]}`);
}
