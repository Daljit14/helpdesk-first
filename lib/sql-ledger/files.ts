import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SQL_EXTRA_PROBES } from "./extras";
import { SQL_APPLY_ORDER } from "./order";
import { buildLedgerManifest } from "./probes";

export function supabaseSqlFiles(root = process.cwd()): string[] {
  return readdirSync(join(root, "supabase"))
    .filter((file) => file.endsWith(".sql"))
    .sort();
}

export function readOrderedSql(root = process.cwd()) {
  return SQL_APPLY_ORDER.map((file) => ({
    file,
    sql: readFileSync(join(root, "supabase", file), "utf8").replace(
      /\r\n/g,
      "\n"
    ),
  }));
}

export function loadLedgerManifest(root = process.cwd()) {
  return buildLedgerManifest(readOrderedSql(root), SQL_EXTRA_PROBES);
}
