// @vitest-environment node

import { describe, expect, test } from "vitest";
import {
  ledgerChecksum,
  readSelfRecord,
  SELF_RECORD_MARKER,
  stampSelfRecord,
} from "./checksum";
import {
  assertReadOnlyQuery,
  buildDetectionQuery,
  buildVerificationQuery,
  evaluateLedger,
} from "./detect";
import { splitSqlStatements } from "./parse";
import { createSupabaseStubDb } from "./pglite";
import { buildLedgerManifest } from "./probes";

const keys = (sql: string) =>
  buildLedgerManifest([{ file: "a.sql", sql }])[0].probes.map(
    (entry) => entry.key
  );

describe("splitSqlStatements", () => {
  test("drops comments, keeps quoted semicolons and dollar bodies", () => {
    const statements = splitSqlStatements(`
      -- create table public.ghost (id int);
      /* drop table public.x; */
      insert into t values ('a;b', "c;d");
      create function public.f() returns int language sql as $fn$ select 1; $fn$;
      do $$ begin perform 1; end $$;
    `);
    expect(statements.map((entry) => entry.text)).toEqual([
      "insert into t values ('a;b', \"c;d\")",
      "create function public.f() returns int language sql as $fn$0$fn$",
      "do $$0$$",
    ]);
    expect(statements[1].bodies).toEqual([" select 1; "]);
    expect(statements[2].bodies).toEqual([" begin perform 1; end "]);
  });

  test("handles doubled quotes inside literals", () => {
    expect(
      splitSqlStatements("select 'it''s; fine'; select 2;").map(
        (entry) => entry.text
      )
    ).toEqual(["select 'it''s; fine'", "select 2"]);
  });
});

describe("buildLedgerManifest", () => {
  test("derives table, column, RLS, policy, index, trigger and bucket probes", () => {
    const found = keys(`
      create table if not exists public.items (id uuid primary key, name text not null);
      alter table public.items add column if not exists note text;
      alter table public.items enable row level security;
      create policy "Owners read items" on public.items for select using (true);
      create index if not exists items_name_idx on public.items (name);
      create trigger items_touch before update on public.items
        for each row execute function public.touch();
      insert into storage.buckets (id, name, public) values ('item-files', 'item-files', false)
        on conflict (id) do nothing;
    `);
    expect(found).toEqual(
      expect.arrayContaining([
        "table:items",
        "column:items.note",
        "rls:items",
        "policy:items:Owners read items",
        "index:items_name_idx",
        "trigger:items:items_touch",
        "bucket:item-files",
      ])
    );
  });

  test("probes inline columns and realtime publication membership", () => {
    const found = keys(`
      create table public.events (
        id uuid primary key,
        "actor_id" uuid references auth.users(id),
        kind text check (kind in ('a', 'b')),
        constraint events_kind_unique unique (kind)
      );
      do $$ begin
        alter publication supabase_realtime add table public.events;
      exception when duplicate_object then null;
      end $$;
    `);
    expect(found).toEqual(
      expect.arrayContaining([
        "column:events.id",
        "column:events.actor_id",
        "column:events.kind",
        "publication:supabase_realtime:events",
      ])
    );
    expect(found).not.toContain("column:events.constraint");
  });

  test("probes search_path pins, revoked grants and policy roles", () => {
    const found = keys(`
      alter function public.guard() set search_path = '';
      revoke execute on function public.rpc(uuid, text)
        from public, anon, authenticated;
      grant execute on function public.rpc(uuid, text) to authenticated;
      alter policy "Members read" on public.items to authenticated;
    `);
    expect(found).toEqual(
      expect.arrayContaining([
        "function_config:guard()",
        "privilege:rpc(uuid,text):anon:revoked",
        "privilege:rpc(uuid,text):authenticated:granted",
        "policy_roles:items:Members read",
      ])
    );
    expect(found).not.toContain(
      "privilege:rpc(uuid,text):authenticated:revoked"
    );
  });

  test("ignores objects that only appear in comments", () => {
    expect(keys("-- create table public.ghost (id int);\nselect 1;")).toEqual(
      []
    );
  });

  test("later redefinitions supersede earlier function bodies", () => {
    const fn = (body: string) =>
      `create or replace function public.f() returns int language sql as $$ ${body} $$;`;
    const [first, second] = buildLedgerManifest([
      { file: "one.sql", sql: fn("select 1") },
      { file: "two.sql", sql: fn("select 2") },
    ]);
    // The earlier file accepts its own body or the later redefinition.
    expect(
      first.probes.find((entry) => entry.kind === "function_body")?.sql
    ).toContain(") or (");
    expect(second.probes.find((entry) => entry.kind === "function")?.own).toBe(
      false
    );
    expect(
      second.probes.find((entry) => entry.kind === "function_body")?.own
    ).toBe(true);
    expect(second.supersedes.length).toBeGreaterThan(0);
  });

  test("a growing check list keeps the earlier file provable", () => {
    const check = (values: string) =>
      `alter table public.t drop constraint if exists t_kind_check;
       alter table public.t add constraint t_kind_check check (kind in (${values}));`;
    const growing = buildLedgerManifest([
      { file: "one.sql", sql: check("'a', 'b'") },
      { file: "two.sql", sql: check("'a', 'b', 'c'") },
    ]);
    expect(
      growing[0].probes.find((entry) => entry.kind === "check_values")?.values
    ).toEqual(["a", "b"]);
    const shrinking = buildLedgerManifest([
      { file: "one.sql", sql: check("'a', 'b'") },
      { file: "two.sql", sql: check("'a', 'b', 'c'") },
      { file: "three.sql", sql: check("'a', 'c'") },
    ]);
    for (const earlier of shrinking.slice(0, 2))
      expect(
        earlier.probes.some((entry) => entry.kind === "check_values")
      ).toBe(false);
    expect(shrinking[2].supersedes).toEqual(
      expect.arrayContaining(["two.sql check_values:t:t_kind_check"])
    );
  });

  test("dropping a table removes its earlier probes", () => {
    const [first, second] = buildLedgerManifest([
      {
        file: "one.sql",
        sql: "create table public.old (id int); alter table public.old enable row level security;",
      },
      { file: "two.sql", sql: "drop table if exists public.old;" },
    ]);
    expect(first.probes).toEqual([]);
    expect(second.supersedes).toEqual(
      expect.arrayContaining(["one.sql table:old"])
    );
  });
});

describe("evaluateLedger", () => {
  const manifest = [
    {
      file: "a.sql",
      supersedes: [],
      probes: [
        {
          key: "table:public.a",
          kind: "table" as const,
          sql: "true",
          own: true,
        },
        { key: "rls:public.a", kind: "rls" as const, sql: "true", own: true },
      ],
    },
    {
      file: "b.sql",
      supersedes: [],
      probes: [
        {
          key: "table:public.a",
          kind: "table" as const,
          sql: "true",
          own: false,
        },
      ],
    },
  ];
  test("reports applied, partial, not applied and undetectable", () => {
    const status = (rows: [string, string, boolean][]) =>
      evaluateLedger(
        manifest,
        rows.map(([file, key, ok]) => ({ file, key, ok }))
      ).map((entry) => entry.status);
    expect(
      status([
        ["a.sql", "table:public.a", true],
        ["a.sql", "rls:public.a", true],
      ])
    ).toEqual(["applied", "not_applied"]);
    expect(status([["a.sql", "table:public.a", true]])).toEqual([
      "partial",
      "not_applied",
    ]);
    expect(status([["b.sql", "table:public.a", true]])).toEqual([
      "not_applied",
      "applied",
    ]);
    expect(status([])).toEqual(["not_applied", "not_applied"]);
  });
});

describe("detection query", () => {
  test("is a single read-only SELECT", () => {
    const query = buildDetectionQuery(
      buildLedgerManifest([
        {
          file: "a.sql",
          sql: `create table public.a (id int); create policy "Owners update a" on public.a for update using (true);`,
        },
      ])
    );
    expect(() => assertReadOnlyQuery(query)).not.toThrow();
    expect(() => assertReadOnlyQuery("select 1; drop table x")).toThrow();
    expect(() => assertReadOnlyQuery("delete from public.a")).toThrow();
    expect(() => assertReadOnlyQuery("select 'drop table x'")).not.toThrow();
  });
});

describe("self-record line", () => {
  test("stamping is stable and the checksum ignores the record line", () => {
    const sql = "create table public.a (id int);\n";
    const stamped = stampSelfRecord("a.sql", sql);
    expect(stamped).toContain(SELF_RECORD_MARKER);
    expect(stampSelfRecord("a.sql", stamped)).toBe(stamped);
    expect(readSelfRecord(stamped)).toEqual({
      file: "a.sql",
      checksum: ledgerChecksum(stamped),
    });
    expect(ledgerChecksum(stamped.replaceAll("\n", "\r\n"))).toBe(
      ledgerChecksum(stamped)
    );
    expect(ledgerChecksum(stamped.replace("id int", "id bigint"))).not.toBe(
      readSelfRecord(stamped)?.checksum
    );
  });

  test("verification query reports one file as applied or missing", async () => {
    const manifests = buildLedgerManifest([
      { file: "a.sql", sql: "create table public.items (id int, kind text);" },
    ]);
    const check = buildVerificationQuery(manifests, "a.sql");
    assertReadOnlyQuery(check);
    expect(() => buildVerificationQuery(manifests, "b.sql")).toThrow();
    const { db } = await createSupabaseStubDb();
    try {
      const row = async () => (await db.query(check)).rows[0];
      expect(await row()).toMatchObject({ applied: false, missing: 3 });
      await db.exec("create table public.items (id int);");
      expect(await row()).toMatchObject({
        applied: false,
        missing: 1,
        missing_keys: "column:items.kind",
      });
      await db.exec("alter table public.items add column kind text;");
      expect(await row()).toMatchObject({ applied: true, missing: 0 });
    } finally {
      await db.close();
    }
  });
});
