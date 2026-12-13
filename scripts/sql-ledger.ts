/**
 * Read-only SQL ledger for supabase/*.sql.
 *
 *   npm run sql-ledger -- status [--json] [--backfill]   detect what has run
 *   npm run sql-ledger -- query                          print the detection SELECT
 *   npm run sql-ledger -- verify supabase/<file>.sql...  print a one-row check per file
 *   npm run sql-ledger -- evaluate rows.json             score exported (file, key, ok) rows
 *   npm run sql-ledger -- stamp supabase/<file>.sql...   (re)write self-record lines
 *
 * `status` connects with SUPABASE_DB_URL (a read-only transaction), or with
 * SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF (Management API). It only
 * runs one SELECT over the system catalogs and never reads table rows.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import pg from "pg";
import { stampSelfRecord } from "../lib/sql-ledger/checksum";
import {
  assertReadOnlyQuery,
  buildDetectionQuery,
  buildVerificationQuery,
  evaluateLedger,
  type FileResult,
  type ProbeRow,
} from "../lib/sql-ledger/detect";
import { loadLedgerManifest } from "../lib/sql-ledger/files";
import { SUBSUMED_SQL_FILES } from "../lib/sql-ledger/order";

const LABEL: Record<FileResult["status"], string> = {
  applied: "applied",
  partial: "PARTIAL",
  not_applied: "NOT APPLIED",
  undetectable: "undetectable",
};

async function runQuery(query: string): Promise<ProbeRow[]> {
  assertReadOnlyQuery(query);
  const url = process.env.SUPABASE_DB_URL;
  if (url) {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query("begin transaction read only");
      const result = await client.query<ProbeRow>(query);
      return result.rows;
    } finally {
      await client.query("rollback").catch(() => undefined);
      await client.end();
    }
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.SUPABASE_PROJECT_REF;
  if (!token || !ref)
    throw new Error(
      "Set SUPABASE_DB_URL, or SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF."
    );
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${ref}/database/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    }
  );
  if (!response.ok)
    throw new Error(`Management API returned HTTP ${response.status}.`);
  return (await response.json()) as ProbeRow[];
}

function report(results: FileResult[]): string {
  const lines = [
    "| # | File | Status | Probes passing | First missing objects |",
    "| ---: | --- | --- | ---: | --- |",
    ...results.map(
      (result, index) =>
        `| ${index + 1} | \`${result.file}\` | ${LABEL[result.status]} | ${result.passing}/${result.probes} | ${result.missing
          .slice(0, 3)
          .map((key) => `\`${key}\``)
          .join(", ")} |`
    ),
    "",
  ];
  const pending = results.filter((result) => result.status !== "applied");
  lines.push(
    pending.length ? "Still to run, in this order:" : "Every file is applied.",
    ...pending.map(
      (result, index) =>
        `${index + 1}. \`supabase/${result.file}\`${result.status === "partial" ? " (partly applied or an older version; review before re-running)" : ""}`
    )
  );
  const subsumed = Object.entries(SUBSUMED_SQL_FILES).map(
    ([file, into]) => `- \`${file}\` is folded into \`${into}\`.`
  );
  lines.push(
    "",
    "Subsumed files (show as applied once the other file ran):",
    ...subsumed
  );
  return lines.join("\n");
}

function backfill(results: FileResult[]): string {
  const values = results
    .filter((result) => result.status === "applied")
    .map((result) => `  ('${result.file}', 'schema-detected', 'r0-backfill')`);
  return [
    "-- Owner-run backfill: records files the schema shows as applied. The",
    "-- applied revision is unknown, so the checksum is 'schema-detected'.",
    "insert into public.app_sql_ledger (file_name, checksum, applied_by) values",
    values.join(",\n"),
    "on conflict (file_name, checksum) do nothing;",
  ].join("\n");
}

async function main() {
  const [command = "status", ...args] = process.argv.slice(2);
  const manifests = loadLedgerManifest();
  const query = buildDetectionQuery(manifests);
  if (command === "query") {
    process.stdout.write(`${query};\n`);
    return;
  }
  if (command === "verify") {
    if (args.length === 0) throw new Error("Pass one or more SQL files.");
    for (const path of args) {
      const check = buildVerificationQuery(manifests, basename(path));
      assertReadOnlyQuery(check);
      process.stdout.write(`${check};\n`);
    }
    return;
  }
  if (command === "stamp") {
    for (const path of args) {
      writeFileSync(
        path,
        stampSelfRecord(basename(path), readFileSync(path, "utf8"))
      );
      process.stdout.write(`stamped ${path}\n`);
    }
    return;
  }
  let rows: ProbeRow[];
  if (command === "evaluate") {
    if (!args[0]) throw new Error("Pass the exported rows JSON file.");
    rows = JSON.parse(readFileSync(args[0], "utf8")) as ProbeRow[];
  } else if (command === "status") {
    rows = await runQuery(query);
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
  const results = evaluateLedger(manifests, rows);
  if (args.includes("--json"))
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  else process.stdout.write(`${report(results)}\n`);
  if (args.includes("--backfill"))
    process.stdout.write(`\n${backfill(results)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
});
