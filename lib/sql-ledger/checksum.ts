import { createHash } from "node:crypto";

/** Lines carrying this marker are the file's self-record and excluded from its checksum. */
export const SELF_RECORD_MARKER = "-- sql-ledger:self";

export const ledgerChecksum = (sql: string) =>
  `sha256:${createHash("sha256")
    .update(
      sql
        .replace(/\r\n/g, "\n")
        .split("\n")
        .filter((line) => !line.includes(SELF_RECORD_MARKER))
        .join("\n"),
      "utf8"
    )
    .digest("hex")}`;

export const selfRecordLine = (file: string, checksum: string) =>
  `do $$ begin if to_regprocedure('public.app_sql_ledger_record(text,text)') is not null then perform public.app_sql_ledger_record('${file}', '${checksum}'); end if; end $$; ${SELF_RECORD_MARKER}`;

const SELF_RECORD =
  /perform public\.app_sql_ledger_record\('([^']+)', '([^']+)'\)/;

export function readSelfRecord(
  sql: string
): { file: string; checksum: string } | null {
  const line = sql
    .split("\n")
    .find((entry) => entry.includes(SELF_RECORD_MARKER));
  const match = line ? SELF_RECORD.exec(line) : null;
  return match ? { file: match[1], checksum: match[2] } : null;
}

/** Returns the SQL with its self-record line (re)written for the current content. */
export function stampSelfRecord(file: string, sql: string): string {
  const body = sql
    .split("\n")
    .filter((line) => !line.includes(SELF_RECORD_MARKER))
    .join("\n")
    .replace(/\n*$/, "\n");
  const draft = `${body}\n${selfRecordLine(file, "pending")}\n`;
  return `${body}\n${selfRecordLine(file, ledgerChecksum(draft))}\n`;
}
