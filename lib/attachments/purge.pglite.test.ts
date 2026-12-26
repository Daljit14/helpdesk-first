// @vitest-environment node
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readOrderedSql } from "@/lib/sql-ledger/files";
import { createSupabaseStubDb } from "@/lib/sql-ledger/pglite";

/**
 * Runs the real function: its output columns share names with table columns,
 * which Postgres only rejects when the function is called.
 */
describe("purge_expired_attachments", () => {
  let db: Awaited<ReturnType<typeof createSupabaseStubDb>>["db"];
  const USER = "00000000-0000-4000-8000-0000000000a1";
  const ORG = "00000000-0000-4000-8000-000000000001";
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const setRole = (role: string) =>
    db.query("select set_config('request.jwt.claim.role', $1, false)", [role]);

  beforeAll(async () => {
    const stub = await createSupabaseStubDb();
    db = stub.db;
    for (const { sql } of readOrderedSql()) await stub.apply(sql);
    await db.exec(`
      insert into auth.users (id, email) values ('${USER}', 'a@one.test');
      insert into public.organizations (id, name) values ('${ORG}', 'Org one');
    `);
  }, 120_000);
  afterAll(() => db?.close());

  test("removes only expired files that are not on legal hold", async () => {
    const add = (n: number, expires: string, hold: boolean) =>
      db.query(
        `insert into public.ticket_attachments
          (id, organization_id, uploader_id, status, original_name, byte_size,
            storage_path, expires_at, legal_hold)
         values ($1, $2, $3, 'ready', 'a.png', 1, $4, now() + $5::interval, $6)`,
        [id(n), ORG, USER, `files/${n}`, expires, hold]
      );
    await add(1, "-1 day", false);
    await add(2, "1 day", false);
    await add(3, "-1 day", true);

    await setRole("service_role");
    const purged = await db.query(
      "select * from public.purge_expired_attachments()"
    );
    expect(purged.rows).toEqual([
      { attachment_id: id(1), storage_path: "files/1" },
    ]);

    const rows = await db.query(
      "select id, status from public.ticket_attachments order by id"
    );
    expect(rows.rows).toEqual([
      { id: id(1), status: "deleted" },
      { id: id(2), status: "ready" },
      { id: id(3), status: "ready" },
    ]);
    const events = await db.query(
      "select attachment_id, event_type from public.attachment_events"
    );
    expect(events.rows).toEqual([
      { attachment_id: id(1), event_type: "retention_purged" },
    ]);
  });

  test("rejects callers that are not the service role", async () => {
    await setRole("authenticated");
    await expect(
      db.query("select * from public.purge_expired_attachments()")
    ).rejects.toThrow("service role required");
  });
});
