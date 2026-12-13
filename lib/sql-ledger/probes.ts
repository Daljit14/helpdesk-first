import { createHash } from "node:crypto";
import { splitSqlStatements, type SqlStatement } from "./parse";

export type ProbeKind =
  | "table"
  | "column"
  | "function"
  | "function_body"
  | "policy"
  | "index"
  | "trigger"
  | "constraint"
  | "check_values"
  | "rls"
  | "bucket"
  | "publication"
  | "function_config"
  | "privilege"
  | "policy_roles"
  | "custom";

export type Probe = {
  /** Stable object key, e.g. `policy:tickets:Owners read tickets`. */
  key: string;
  kind: ProbeKind;
  /** Boolean SQL expression; read-only catalog lookups only. */
  sql: string;
  /** True when no earlier file in the apply order creates the same object. */
  own: boolean;
  /** Literal values a `check_values` probe requires. */
  values?: string[];
};

export type FileManifest = {
  file: string;
  probes: Probe[];
  /** Earlier probes this file makes stale (re-definitions and drops). */
  supersedes: string[];
};

type Action =
  | { type: "create"; probe: Omit<Probe, "own">; table?: string }
  | { type: "drop"; key: string; table?: string };

const lit = (value: string) => `'${value.replaceAll("'", "''")}'`;
const reg = (table: string) => `to_regclass(${lit(`public.${table}`)})`;
const likeEscape = (value: string) =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

export const md5 = (value: string) =>
  createHash("md5").update(value, "utf8").digest("hex");

const probe = {
  table: (table: string) => ({
    key: `table:${table}`,
    kind: "table" as const,
    sql: `${reg(table)} is not null`,
  }),
  column: (table: string, column: string) => ({
    key: `column:${table}.${column}`,
    kind: "column" as const,
    sql: `exists (select 1 from pg_catalog.pg_attribute where attrelid = ${reg(table)} and attname = ${lit(column)} and not attisdropped)`,
  }),
  fn: (name: string) => ({
    key: `function:${name}`,
    kind: "function" as const,
    sql: `exists (select 1 from pg_catalog.pg_proc where pronamespace = 'public'::regnamespace and proname = ${lit(name)})`,
  }),
  fnBody: (name: string, body: string) => ({
    key: `function_body:${name}`,
    kind: "function_body" as const,
    sql: `exists (select 1 from pg_catalog.pg_proc where pronamespace = 'public'::regnamespace and proname = ${lit(name)} and md5(prosrc) = ${lit(md5(body))})`,
  }),
  policy: (table: string, name: string) => ({
    key: `policy:${table}:${name}`,
    kind: "policy" as const,
    sql: `exists (select 1 from pg_catalog.pg_policy where polrelid = ${reg(table)} and polname = ${lit(name)})`,
  }),
  index: (name: string) => ({
    key: `index:${name}`,
    kind: "index" as const,
    sql: `${reg(name)} is not null`,
  }),
  trigger: (table: string, name: string) => ({
    key: `trigger:${table}:${name}`,
    kind: "trigger" as const,
    sql: `exists (select 1 from pg_catalog.pg_trigger where tgrelid = ${reg(table)} and tgname = ${lit(name)} and not tgisinternal)`,
  }),
  constraint: (table: string, name: string) => ({
    key: `constraint:${table}:${name}`,
    kind: "constraint" as const,
    sql: `exists (select 1 from pg_catalog.pg_constraint where conrelid = ${reg(table)} and conname = ${lit(name)})`,
  }),
  checkValues: (table: string, name: string, values: string[]) => ({
    key: `check_values:${table}:${name}`,
    kind: "check_values" as const,
    values,
    sql: `exists (select 1 from pg_catalog.pg_constraint where conrelid = ${reg(table)} and conname = ${lit(name)} and pg_catalog.pg_get_constraintdef(oid) like all (array[${values
      .map((value) => lit(`%'${likeEscape(value.replaceAll("'", "''"))}'%`))
      .join(", ")}]))`,
  }),
  rls: (table: string) => ({
    key: `rls:${table}`,
    kind: "rls" as const,
    sql: `coalesce((select relrowsecurity from pg_catalog.pg_class where oid = ${reg(table)}), false)`,
  }),
  publication: (publication: string, table: string) => ({
    key: `publication:${publication}:${table}`,
    kind: "publication" as const,
    sql: `exists (select 1 from pg_catalog.pg_publication_tables where pubname = ${lit(publication)} and schemaname = 'public' and tablename = ${lit(table)})`,
  }),
  functionConfig: (signature: string, setting: string) => ({
    key: `function_config:${signature}`,
    kind: "function_config" as const,
    sql: `coalesce((select proconfig @> array[${lit(setting)}] from pg_catalog.pg_proc where oid = to_regprocedure(${lit(`public.${signature}`)})), false)`,
  }),
  execute: (signature: string, role: string, granted: boolean) => ({
    key: `privilege:${signature}:${role}:${granted ? "granted" : "revoked"}`,
    kind: "privilege" as const,
    sql: `coalesce(${granted ? "" : "not "}has_function_privilege(${lit(role)}, to_regprocedure(${lit(`public.${signature}`)}), 'EXECUTE'), false)`,
  }),
  policyRoles: (table: string, name: string, roles: string[]) => ({
    key: `policy_roles:${table}:${name}`,
    kind: "policy_roles" as const,
    sql: `coalesce((select array(select rolname::text from pg_catalog.pg_roles where oid = any(polroles) order by 1) = array[${roles.map(lit).join(", ")}]::text[] from pg_catalog.pg_policy where polrelid = ${reg(table)} and polname = ${lit(name)}), false)`,
  }),
  bucket: (id: string) => ({
    key: `bucket:${id}`,
    kind: "bucket" as const,
    sql: `exists (select 1 from storage.buckets where id = ${lit(id)})`,
  }),
};

const ID = String.raw`"?([A-Za-z0-9_]+)"?`;
const PUB = String.raw`(?:"?public"?\.)`;
const NAME = String.raw`(?:"([^"]+)"|([A-Za-z0-9_]+))`;

function all(pattern: string, text: string): RegExpExecArray[] {
  return [...text.matchAll(new RegExp(pattern, "gi"))];
}

function literals(text: string): string[] {
  return [...text.matchAll(/'((?:[^']|'')*)'/g)].map((match) =>
    match[1].replaceAll("''", "'")
  );
}

const TABLE_ELEMENT_KEYWORDS =
  /^(constraint|primary|unique|check|foreign|exclude|like)\b/i;

/** Column names declared inline in `create table name ( … )` starting at `from`. */
function inlineColumns(text: string, from: number): string[] {
  const open = text.indexOf("(", from);
  if (open === -1 || text.slice(from, open).trim() !== "") return [];
  const items: string[] = [];
  let depth = 0;
  let start = open + 1;
  let inString = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === "'") inString = !inString;
    if (inString) continue;
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        items.push(text.slice(start, index));
        break;
      }
    } else if (char === "," && depth === 1) {
      items.push(text.slice(start, index));
      start = index + 1;
    }
  }
  return items.flatMap((item) => {
    const part = item.trim();
    if (TABLE_ELEMENT_KEYWORDS.test(part)) return [];
    const name = /^"?([A-Za-z0-9_]+)"?\s/.exec(part);
    return name ? [name[1]] : [];
  });
}

function statementActions(statement: SqlStatement): Action[] {
  const { text, bodies } = statement;
  const actions: Action[] = [];
  if (/^do\s/i.test(text) && bodies[0] !== undefined) {
    for (const inner of splitSqlStatements(bodies[0]))
      actions.push(
        ...statementActions({
          ...inner,
          text: inner.text.replace(/^begin\s+/i, ""),
        })
      );
    return actions;
  }
  const fn = new RegExp(
    String.raw`^create (?:or replace )?function ${PUB}${ID}\s*\(`,
    "i"
  ).exec(text);
  if (fn) {
    actions.push({ type: "create", probe: probe.fn(fn[1]) });
    const body = /\$[A-Za-z_]*\$(\d+)\$[A-Za-z_]*\$/.exec(text);
    if (body) {
      const source = bodies[Number(body[1])];
      if (source !== undefined)
        actions.push({ type: "create", probe: probe.fnBody(fn[1], source) });
    }
    return actions;
  }
  for (const match of all(
    String.raw`create (?:unlogged )?table (?:if not exists )?${PUB}${ID}`,
    text
  )) {
    actions.push({
      type: "create",
      probe: probe.table(match[1]),
      table: match[1],
    });
    for (const column of inlineColumns(text, match.index + match[0].length))
      actions.push({ type: "create", probe: probe.column(match[1], column) });
  }
  for (const match of all(
    String.raw`alter publication ${ID} (add|drop) table ((?:${PUB}?${ID}(?:\s*,\s*)?)+)`,
    text
  ))
    for (const table of match[3].split(",")) {
      const name = table
        .trim()
        .replace(/^"?public"?\./i, "")
        .replaceAll('"', "");
      if (match[2].toLowerCase() === "add")
        actions.push({
          type: "create",
          probe: probe.publication(match[1], name),
        });
      else
        actions.push({ type: "drop", key: `publication:${match[1]}:${name}` });
    }
  for (const match of all(
    String.raw`create (?:or replace )?(?:materialized )?view (?:if not exists )?${PUB}${ID}`,
    text
  ))
    actions.push({ type: "create", probe: probe.table(match[1]) });
  for (const match of all(
    String.raw`drop (?:table|view|materialized view) (?:if exists )?${PUB}${ID}`,
    text
  ))
    actions.push({ type: "drop", key: `table:${match[1]}`, table: match[1] });
  for (const match of all(
    String.raw`drop function (?:if exists )?${PUB}${ID}`,
    text
  )) {
    actions.push({ type: "drop", key: `function:${match[1]}` });
    actions.push({ type: "drop", key: `function_body:${match[1]}` });
  }
  for (const match of all(
    String.raw`create policy ${NAME} on ${PUB}${ID}`,
    text
  ))
    actions.push({
      type: "create",
      probe: probe.policy(match[3], match[1] ?? match[2]),
    });
  for (const match of all(
    String.raw`drop policy (?:if exists )?${NAME} on ${PUB}${ID}`,
    text
  )) {
    actions.push({
      type: "drop",
      key: `policy:${match[3]}:${match[1] ?? match[2]}`,
    });
    actions.push({
      type: "drop",
      key: `policy_roles:${match[3]}:${match[1] ?? match[2]}`,
    });
  }
  for (const match of all(
    String.raw`alter policy ${NAME} on ${PUB}${ID} to ([a-z_,\s]+)`,
    text
  ))
    actions.push({
      type: "create",
      probe: probe.policyRoles(
        match[3],
        match[1] ?? match[2],
        match[4]
          .split(",")
          .map((role) => role.trim().toLowerCase())
          .sort()
      ),
    });
  const fnSignature = String.raw`${PUB}${ID}\s*\(([^)]*)\)`;
  const signature = (name: string, args: string) =>
    `${name}(${args
      .split(",")
      .map((arg) => arg.trim().toLowerCase())
      .filter(Boolean)
      .join(",")})`;
  for (const match of all(
    String.raw`alter function ${fnSignature} set search_path\s*(?:=|to)\s*(''|[a-z_,\s]+)`,
    text
  )) {
    const value = match[3].trim();
    actions.push({
      type: "create",
      probe: probe.functionConfig(
        signature(match[1], match[2]),
        `search_path=${value === "''" ? '""' : value}`
      ),
    });
  }
  for (const match of all(
    String.raw`(revoke|grant) execute on function ${fnSignature} (?:from|to) ([a-z_,\s]+)`,
    text
  ))
    for (const role of match[4].split(",").map((item) => item.trim()))
      if (API_ROLES.has(role)) {
        const fn = signature(match[2], match[3]);
        const granted = match[1].toLowerCase() === "grant";
        actions.push({
          type: "drop",
          key: `privilege:${fn}:${role}:${granted ? "revoked" : "granted"}`,
        });
        actions.push({
          type: "create",
          probe: probe.execute(fn, role, granted),
        });
      }
  for (const match of all(
    String.raw`create (?:unique )?index (?:concurrently )?(?:if not exists )?${ID} on (?:only )?${PUB}${ID}`,
    text
  ))
    actions.push({ type: "create", probe: probe.index(match[1]) });
  for (const match of all(
    String.raw`drop index (?:concurrently )?(?:if exists )?${PUB}?${ID}`,
    text
  ))
    actions.push({ type: "drop", key: `index:${match[1]}` });
  for (const match of all(
    String.raw`create (?:or replace )?(?:constraint )?trigger ${ID} .*? on ${PUB}${ID}`,
    text
  ))
    actions.push({ type: "create", probe: probe.trigger(match[2], match[1]) });
  for (const match of all(
    String.raw`drop trigger (?:if exists )?${ID} on ${PUB}${ID}`,
    text
  ))
    actions.push({ type: "drop", key: `trigger:${match[2]}:${match[1]}` });
  for (const match of all(
    String.raw`insert into storage\.buckets .*?values\s*\(\s*'([^']+)'`,
    text
  ))
    actions.push({ type: "create", probe: probe.bucket(match[1]) });

  const alter = new RegExp(
    String.raw`^alter table (?:if exists )?(?:only )?${PUB}${ID}\s+(.*)$`,
    "i"
  ).exec(text);
  if (alter) {
    const table = alter[1];
    const rest = alter[2];
    if (/^enable row level security/i.test(rest))
      actions.push({ type: "create", probe: probe.rls(table) });
    for (const clause of rest.split(/,(?=\s*(?:add|drop|alter)\s)/i)) {
      const part = clause.trim();
      const addColumn = new RegExp(
        String.raw`^add (?:column )?(?:if not exists )?${ID}`,
        "i"
      ).exec(part);
      const addConstraint = new RegExp(
        String.raw`^add constraint ${ID}\s+(check|unique|primary key|foreign key|exclude)\b(.*)$`,
        "i"
      ).exec(part);
      if (addConstraint) {
        const [, name, kind, definition] = addConstraint;
        actions.push({
          type: "create",
          probe: probe.constraint(table, name),
        });
        const values = literals(definition);
        if (/^check$/i.test(kind) && values.length > 0)
          actions.push({
            type: "create",
            probe: probe.checkValues(table, name, values),
          });
        continue;
      }
      if (addColumn && !/^add constraint\b/i.test(part)) {
        actions.push({
          type: "create",
          probe: probe.column(table, addColumn[1]),
        });
        continue;
      }
      const dropConstraint = new RegExp(
        String.raw`^drop constraint (?:if exists )?${ID}`,
        "i"
      ).exec(part);
      if (dropConstraint) {
        actions.push({
          type: "drop",
          key: `constraint:${table}:${dropConstraint[1]}`,
        });
        actions.push({
          type: "drop",
          key: `check_values:${table}:${dropConstraint[1]}`,
        });
        continue;
      }
      const dropColumn = new RegExp(
        String.raw`^drop (?:column )?(?:if exists )?${ID}`,
        "i"
      ).exec(part);
      if (dropColumn)
        actions.push({
          type: "drop",
          key: `column:${table}.${dropColumn[1]}`,
        });
    }
  }
  return actions;
}

const API_ROLES = new Set(["anon", "authenticated", "service_role"]);

const CONTENT_KINDS = new Set<ProbeKind>(["function_body", "check_values"]);

function belongsToTable(key: string, table: string): boolean {
  return (
    key === `rls:${table}` ||
    key.startsWith(`column:${table}.`) ||
    key.startsWith(`policy:${table}:`) ||
    key.startsWith(`policy_roles:${table}:`) ||
    key.startsWith(`trigger:${table}:`) ||
    key.startsWith(`constraint:${table}:`) ||
    key.startsWith(`check_values:${table}:`)
  );
}

export type ExtraProbe = { key: string; sql: string };

/**
 * Derives detection probes for each SQL file from its DDL, in apply order.
 * A later re-definition (function body, check constraint) or drop makes the
 * earlier file's probe stale, so it is removed there and listed in `supersedes`.
 */
export function buildLedgerManifest(
  files: ReadonlyArray<{ file: string; sql: string }>,
  extras: Readonly<Record<string, ReadonlyArray<ExtraProbe>>> = {}
): FileManifest[] {
  const manifests: FileManifest[] = [];
  const created = new Set<string>();
  for (const { file, sql } of files) {
    const net = new Map<string, Action>();
    const tableDrops = new Set<string>();
    for (const statement of splitSqlStatements(sql))
      for (const action of statementActions(statement)) {
        const key = action.type === "create" ? action.probe.key : action.key;
        net.delete(key);
        net.set(key, action);
        if (action.type === "drop" && action.table)
          tableDrops.add(action.table);
        if (action.type === "create" && action.table)
          tableDrops.delete(action.table);
      }
    const manifest: FileManifest = { file, probes: [], supersedes: [] };
    const stale = (predicate: (key: string) => boolean) => {
      for (const earlier of manifests) {
        const keep = earlier.probes.filter((entry) => !predicate(entry.key));
        if (keep.length !== earlier.probes.length) {
          for (const entry of earlier.probes)
            if (predicate(entry.key))
              manifest.supersedes.push(`${earlier.file} ${entry.key}`);
          earlier.probes = keep;
        }
      }
    };
    for (const table of tableDrops) {
      stale((key) => belongsToTable(key, table));
      for (const key of [...created])
        if (belongsToTable(key, table)) created.delete(key);
    }
    for (const [key, action] of net) {
      if (action.type === "drop") {
        stale((entry) => entry === key);
        created.delete(key);
        continue;
      }
      if (action.probe.kind === "function_body") {
        // The earlier file still counts as applied once this redefinition
        // has run, but not if the function drifted to some other body.
        for (const earlier of manifests)
          for (const entry of earlier.probes)
            if (entry.key === key) {
              entry.sql = `(${entry.sql}) or (${action.probe.sql})`;
              manifest.supersedes.push(`${earlier.file} ${entry.key}`);
            }
      }
      if (action.probe.kind === "check_values") {
        // Enumerations only grow: an earlier value list stays provable while
        // the new constraint still contains every value in it.
        const next = new Set(action.probe.values);
        for (const earlier of manifests)
          for (const entry of earlier.probes)
            if (
              entry.key === key &&
              !(entry.values ?? []).every((value) => next.has(value))
            ) {
              earlier.probes = earlier.probes.filter((item) => item !== entry);
              manifest.supersedes.push(`${earlier.file} ${entry.key}`);
            }
      }
      manifest.probes.push({
        ...action.probe,
        own: CONTENT_KINDS.has(action.probe.kind) || !created.has(key),
      });
    }
    for (const extra of extras[file] ?? [])
      manifest.probes.push({ ...extra, kind: "custom", own: true });
    for (const entry of manifest.probes) created.add(entry.key);
    manifests.push(manifest);
  }
  return manifests;
}
