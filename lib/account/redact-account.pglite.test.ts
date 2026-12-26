// @vitest-environment node
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readOrderedSql } from "@/lib/sql-ledger/files";
import { createSupabaseStubDb } from "@/lib/sql-ledger/pglite";

const ORG = "00000000-0000-4000-8000-000000000001";
const LEAVER = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const STAFF = "00000000-0000-4000-8000-0000000000a3";
const TICKET = "00000000-0000-4000-8000-0000000000b1";
const OTHER_TICKET = "00000000-0000-4000-8000-0000000000b2";
const SECRET = "PRIVATE-TEXT";

describe("redact_account", () => {
  let db: Awaited<ReturnType<typeof createSupabaseStubDb>>["db"];
  const redact = (user: string) =>
    db.query("select public.redact_account($1)", [user]);
  const due = (user: string, after = "-1 day") =>
    db.query(
      `insert into public.account_deletion_requests (user_id, requested_at, delete_after)
       values ($1, now() - interval '20 days', now() + $2::interval)
       on conflict (user_id) do update set delete_after = excluded.delete_after`,
      [user, after]
    );

  beforeAll(async () => {
    const stub = await createSupabaseStubDb();
    db = stub.db;
    for (const { sql } of readOrderedSql()) await stub.apply(sql);
    await db.exec(`
      insert into auth.users (id, email) values
        ('${LEAVER}', 'Leaver@one.test'), ('${OTHER}', 'other@one.test'), ('${STAFF}', 'staff@one.test');
      insert into public.organizations (id, name) values ('${ORG}', 'Org one') on conflict do nothing;
      insert into public.organization_members (organization_id, user_id, role) values
        ('${ORG}', '${LEAVER}', 'requester'), ('${ORG}', '${OTHER}', 'requester'), ('${ORG}', '${STAFF}', 'support_agent')
        on conflict (organization_id, user_id) do update set role = excluded.role;
      insert into public.organization_invitations (organization_id, email, role, token_hash, invited_by)
        values ('${ORG}', 'leaver@one.test', 'requester', 'h', '${STAFF}');
      insert into public.tickets (id, user_id, organization_id, issue_id, issue_title, message, diagnostic_answers, satisfaction_comment) values
        ('${TICKET}', '${LEAVER}', '${ORG}', 'x', 'Wi-Fi', '${SECRET}', '[{"answer":"${SECRET}"}]', '${SECRET}'),
        ('${OTHER_TICKET}', '${OTHER}', '${ORG}', 'x', 'Wi-Fi', 'OTHER-TEXT', '[]', null);
      insert into public.ticket_comments (ticket_id, organization_id, author_id, author_type, visibility, message) values
        ('${TICKET}', '${ORG}', '${LEAVER}', 'user', 'public', '${SECRET}'),
        ('${TICKET}', '${ORG}', '${STAFF}', 'employee', 'public', 'STAFF-REPLY');
      insert into public.ticket_system_events (ticket_id, organization_id, event_type, actor_type, actor_id, detail) values
        ('${TICKET}', '${ORG}', 'comment.created', 'user', '${LEAVER}', '{"preview":"${SECRET}","keep":1}');
      insert into public.ticket_investigations (ticket_id, organization_id, user_id, context)
        values ('${TICKET}', '${ORG}', '${LEAVER}', '{"t":"${SECRET}"}');
      insert into public.ticket_attachments (organization_id, ticket_id, uploader_id, status, original_name, byte_size, storage_path, legal_hold) values
        ('${ORG}', '${TICKET}', '${LEAVER}', 'ready', '${SECRET}.png', 1, 'a', false),
        ('${ORG}', '${TICKET}', '${LEAVER}', 'ready', 'held.png', 1, 'b', true);
      insert into public.bookmarks (user_id, issue_id) values ('${LEAVER}', 'x'), ('${OTHER}', 'x');
      select set_config('request.jwt.claim.role', 'service_role', false);
    `);
  }, 120_000);
  afterAll(() => db?.close());

  test("refuses without a due request, for staff, and for other roles", async () => {
    await expect(redact(LEAVER)).rejects.toThrow("no deletion is due");
    await due(LEAVER, "1 day");
    await expect(redact(LEAVER)).rejects.toThrow("no deletion is due");
    await due(STAFF);
    await expect(redact(STAFF)).rejects.toThrow("staff accounts");
    await due(LEAVER);
    await db.exec(
      "select set_config('request.jwt.claim.role', 'authenticated', false)"
    );
    await expect(redact(LEAVER)).rejects.toThrow("service role required");
    await db.exec(
      "select set_config('request.jwt.claim.role', 'service_role', false)"
    );
  });

  test("removes the person's text everywhere and nobody else's", async () => {
    await redact(LEAVER);
    const tables = await db.query<{ t: string }>(
      `select table_name as t from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'`
    );
    const leaks: string[] = [];
    for (const { t } of tables.rows) {
      const found = await db.query<{ n: number }>(
        `select count(*)::int as n from public."${t}" x
         where x::text ilike '%${SECRET}%' or x::text ilike '%leaver@one.test%'`
      );
      if (found.rows[0].n) leaks.push(t);
    }
    expect(leaks).toEqual([]);

    const rows = async (sql: string) => (await db.query(sql)).rows;
    expect(
      await rows("select message from public.ticket_comments order by id")
    ).toEqual([
      { message: "[Removed: account deleted]" },
      { message: "STAFF-REPLY" },
    ]);
    expect(
      await rows(
        `select message from public.tickets where id = '${OTHER_TICKET}'`
      )
    ).toEqual([{ message: "OTHER-TEXT" }]);
    expect(await rows("select user_id from public.bookmarks")).toEqual([
      { user_id: OTHER },
    ]);
    expect(
      await rows(
        "select original_name, status from public.ticket_attachments order by original_name"
      )
    ).toEqual([
      { original_name: "held.png", status: "ready" },
      { original_name: "removed", status: "deleted" },
    ]);
    // The event itself survives, without the excerpt.
    expect(
      await rows(
        "select detail from public.ticket_system_events where event_type = 'comment.created'"
      )
    ).toEqual([{ detail: { keep: 1 } }]);
  });

  test("can run again after a failure later in the process", async () => {
    await expect(redact(LEAVER)).resolves.toBeDefined();
  });

  test("ticket events still refuse every other change", async () => {
    await db.exec(`insert into public.ticket_system_events (ticket_id, organization_id, event_type, actor_type, detail)
      values ('${OTHER_TICKET}', '${ORG}', 'comment.created', 'user', '{"preview":"a","keep":1}')`);
    for (const change of [
      `detail = '{"preview":"b","keep":1}'`,
      `detail = '{"keep":2}'`,
      `detail = detail - 'preview', event_type = 'ticket.created'`,
      `actor_type = 'employee'`,
    ])
      await expect(
        db.exec(
          `update public.ticket_system_events set ${change} where ticket_id = '${OTHER_TICKET}'`
        )
      ).rejects.toThrow("immutable");
    await expect(
      db.exec("delete from public.ticket_system_events")
    ).rejects.toThrow("immutable");
  });
});
