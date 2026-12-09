import { readSelfRecord, ledgerChecksum } from "@/lib/sql-ledger/checksum";
import {
  assertReadOnlyQuery,
  buildDetectionQuery,
  evaluateLedger,
  type FileResult,
} from "@/lib/sql-ledger/detect";
import {
  loadLedgerManifest,
  readOrderedSql,
  supabaseSqlFiles,
} from "@/lib/sql-ledger/files";
import {
  requiresSelfRecord,
  SQL_APPLY_ORDER,
  SUBSUMED_SQL_FILES,
} from "@/lib/sql-ledger/order";
import { createSupabaseStubDb } from "@/lib/sql-ledger/pglite";
import { SQL_LEDGER_CASE_IDS } from "./sql-ledger-cases";

export { SQL_LEDGER_CASE_IDS };

export type SqlLedgerEvalCase = {
  caseId: string;
  sqlLedgerOk: boolean;
  detail?: string;
};

const order = SQL_APPLY_ORDER as readonly string[];

function prefixMismatches(results: FileResult[], applied: number): string[] {
  return results.flatMap((result, index) => {
    const subsumer = SUBSUMED_SQL_FILES[result.file];
    const expectApplied =
      index < applied ||
      (subsumer !== undefined && order.indexOf(subsumer) < applied);
    // A file not yet run may look partial (an earlier file created some of
    // its objects), but it must never look applied.
    const ok = expectApplied
      ? result.status === "applied"
      : applied === 0
        ? result.status === "not_applied"
        : result.status === "not_applied" || result.status === "partial";
    return ok ? [] : [`${result.file}=${result.status}`];
  });
}

/**
 * Applies every supabase/*.sql file in order to a Supabase-shaped PGlite
 * database and checks after each file that the ledger reports exactly the
 * files applied so far.
 */
let cached: Promise<SqlLedgerEvalCase[]> | undefined;

/** The SQL files only change between processes, so one run per process suffices. */
export function runSqlLedgerEvalCases(): Promise<SqlLedgerEvalCase[]> {
  cached ??= evaluateSqlLedger();
  return cached;
}

async function evaluateSqlLedger(): Promise<SqlLedgerEvalCase[]> {
  const cases: SqlLedgerEvalCase[] = [];
  const push = (caseId: string, problems: string[]) =>
    cases.push({
      caseId,
      sqlLedgerOk: problems.length === 0,
      ...(problems.length ? { detail: problems.slice(0, 5).join("; ") } : {}),
    });

  const onDisk = supabaseSqlFiles();
  push("sql_ledger_every_file_ordered", [
    ...onDisk
      .filter((file) => !order.includes(file))
      .map((f) => `unordered ${f}`),
    ...order.filter((file) => !onDisk.includes(file)).map((f) => `gone ${f}`),
    ...order.filter((file, index) => order.indexOf(file) !== index),
  ]);

  const manifests = loadLedgerManifest();
  const query = buildDetectionQuery(manifests);
  const files = readOrderedSql();
  const { db, apply, detect } = await createSupabaseStubDb();
  try {
    const readOnly: string[] = [];
    try {
      assertReadOnlyQuery(query);
      await db.exec("begin transaction read only;");
      await detect(query);
    } catch (error) {
      readOnly.push((error as Error).message);
    } finally {
      await db.exec("rollback;");
    }
    push("sql_ledger_detection_read_only", readOnly);

    push(
      "sql_ledger_empty_db_none_applied",
      prefixMismatches(evaluateLedger(manifests, await detect(query)), 0)
    );

    const prefix: string[] = [];
    let results: FileResult[] = [];
    for (const [index, { file, sql }] of files.entries()) {
      try {
        await apply(sql);
      } catch (error) {
        prefix.push(`${file} failed: ${(error as Error).message}`);
        break;
      }
      results = evaluateLedger(manifests, await detect(query));
      prefix.push(
        ...prefixMismatches(results, index + 1).map(
          (entry) => `after ${file}: ${entry}`
        )
      );
    }
    push("sql_ledger_prefix_detection", prefix);
    push(
      "sql_ledger_full_schema_all_applied",
      results.length === files.length
        ? results
            .filter((result) => result.status !== "applied")
            .map((result) => `${result.file}=${result.status}`)
        : ["not every file applied"]
    );

    const selfRecorded = files.filter(({ file }) => requiresSelfRecord(file));
    push(
      "sql_ledger_self_record_checksums",
      selfRecorded.flatMap(({ file, sql }) => {
        const record = readSelfRecord(sql);
        if (!record) return [`${file} has no self-record line`];
        if (record.file !== file) return [`${file} records ${record.file}`];
        return record.checksum === ledgerChecksum(sql)
          ? []
          : [`${file} checksum is stale`];
      })
    );
    const ledger = (
      await db.query<{ file_name: string; checksum: string }>(
        "select file_name, checksum from public.app_sql_ledger"
      )
    ).rows;
    push(
      "sql_ledger_self_records_on_apply",
      selfRecorded
        .filter(
          ({ file, sql }) =>
            !ledger.some(
              (row) =>
                row.file_name === file && row.checksum === ledgerChecksum(sql)
            )
        )
        .map(({ file }) => `${file} not recorded`)
    );
  } finally {
    await db.close();
  }
  return cases;
}
