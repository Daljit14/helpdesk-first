// @vitest-environment node
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase.test-helper";

const mocks = vi.hoisted(() => ({ user: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/supabase/user", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  cancelAccountDeletion,
  requestAccountDeletion,
} from "@/app/actions/account";
import { GET as exportData } from "@/app/api/account/export/route";
import { GET as sweep } from "@/app/api/cron/account-deletions/route";
import { processDueAccountDeletions } from "./deletion";

const user = {
  id: "me",
  email: "Me@one.test",
  user_metadata: { full_name: "Me" },
  app_metadata: { providers: ["email"] },
  created_at: "2026-01-01",
} as unknown as User;
const PAST = "2020-01-01T00:00:00.000Z";

let fake: ReturnType<typeof createFakeSupabase>;
const form = (email: string) => {
  const data = new FormData();
  data.set("email", email);
  return data;
};

beforeEach(() => {
  vi.stubEnv("HELP_DESK_ACCOUNT_DATA_ENABLED", "true");
  vi.stubEnv("HELP_DESK_ACCOUNT_DELETION_ENABLED", "true");
  mocks.user.mockResolvedValue(user);
  fake = createFakeSupabase({
    organization_members: [{ user_id: "me", role: "requester" }],
    tickets: [
      {
        id: "t1",
        user_id: "me",
        message: "mine",
        attachment_path: "me/old.png",
      },
      { id: "t2", user_id: "someone", message: "theirs" },
    ],
    ticket_comments: [
      {
        id: 1,
        ticket_id: "t1",
        author_id: "me",
        author_type: "user",
        visibility: "public",
        message: "hi",
      },
      {
        id: 2,
        ticket_id: "t1",
        author_id: "s",
        author_type: "employee",
        visibility: "public",
        message: "reply",
      },
      {
        id: 3,
        ticket_id: "t1",
        author_id: "s",
        author_type: "employee",
        visibility: "internal",
        message: "STAFF NOTE",
      },
      {
        id: 4,
        ticket_id: "t2",
        author_id: "someone",
        author_type: "user",
        visibility: "public",
        message: "theirs",
      },
    ],
    ticket_attachments: [
      {
        id: "a",
        uploader_id: "me",
        storage_path: "p1",
        quarantine_path: null,
        legal_hold: false,
      },
      {
        id: "b",
        uploader_id: "me",
        storage_path: "held",
        quarantine_path: null,
        legal_hold: true,
      },
    ],
    account_deletion_requests: [],
  });
  mocks.admin.mockReturnValue(fake.client);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("data export", () => {
  test("contains the person's data and no staff notes or other people's", async () => {
    const response = await exportData();
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toMatch(/STAFF NOTE|theirs/);
    expect(JSON.parse(text).tickets).toMatchObject([
      {
        message: "mine",
        comments: [
          { from: "you", message: "hi" },
          { from: "support", message: "reply" },
        ],
      },
    ]);
  });

  test("is hidden when off and refuses signed-out visitors", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await exportData()).status).toBe(401);
    vi.stubEnv("HELP_DESK_ACCOUNT_DATA_ENABLED", "false");
    expect((await exportData()).status).toBe(404);
  });

  test("fails instead of handing over a partial file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fake.failOn = "bookmarks";
    expect((await exportData()).status).toBe(500);
  });

  test("includes rows past the first page", async () => {
    fake.tables.bookmarks = Array.from({ length: 1201 }, (_, i) => ({
      user_id: "me",
      issue_id: `i${i}`,
    }));
    expect((await (await exportData()).json()).bookmarks).toHaveLength(1201);
  });
});

describe("asking for deletion", () => {
  test("needs the right email, then waits 14 days without moving the date", async () => {
    expect(await requestAccountDeletion(null, form("other@one.test"))).toEqual({
      error: "That doesn't match your account's email address.",
    });
    expect(
      await requestAccountDeletion(null, form(" me@ONE.test "))
    ).toBeNull();
    const [row] = fake.tables.account_deletion_requests;
    const days =
      (Date.parse(String(row.delete_after)) -
        Date.parse(String(row.requested_at))) /
      86_400_000;
    expect(days).toBe(14);
    const first = row.delete_after;
    row.requested_at = PAST;
    await requestAccountDeletion(null, form("me@one.test"));
    expect(fake.tables.account_deletion_requests).toMatchObject([
      { requested_at: PAST, delete_after: first },
    ]);
  });

  test("refuses staff", async () => {
    fake.tables.organization_members[0].role = "support_agent";
    expect(
      (await requestAccountDeletion(null, form("me@one.test")))?.error
    ).toMatch(/Staff accounts/);
    expect(fake.tables.account_deletion_requests).toEqual([]);
  });

  test("can be cancelled until the content is gone", async () => {
    await requestAccountDeletion(null, form("me@one.test"));
    fake.tables.account_deletion_requests[0].redacted_at = PAST;
    await cancelAccountDeletion();
    expect(fake.tables.account_deletion_requests).toHaveLength(1);
    fake.tables.account_deletion_requests[0].redacted_at = null;
    await cancelAccountDeletion();
    expect(fake.tables.account_deletion_requests).toHaveLength(0);
  });
});

describe("the daily deletion job", () => {
  const queue = (delete_after: string) =>
    (fake.tables.account_deletion_requests = [
      { user_id: "me", delete_after, completed_at: null },
    ]);
  const run = () =>
    processDueAccountDeletions(fake.client as unknown as SupabaseClient);

  test("removes files, then text, then the sign-in, and records it", async () => {
    queue(PAST);
    expect(await run()).toEqual({ deleted: 1, failed: 0 });
    expect(fake.calls).toEqual([
      "remove ticket-attachments-private p1",
      "remove ticket-attachments me/old.png",
      "rpc redact_account me",
      "deleteUser me soft",
    ]);
    expect(fake.tables.account_deletion_requests[0].completed_at).toBeTruthy();
    expect(await run()).toEqual({ deleted: 0, failed: 0 });
  });

  test("leaves accounts alone before their date", async () => {
    queue("2999-01-01T00:00:00.000Z");
    expect(await run()).toEqual({ deleted: 0, failed: 0 });
    expect(fake.calls).toEqual([]);
  });

  test("stops at a failed step and retries next time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queue(PAST);
    fake.failOn = "redact_account";
    expect(await run()).toEqual({ deleted: 0, failed: 1 });
    expect(fake.calls).not.toContain("deleteUser me soft");
    expect(fake.tables.account_deletion_requests[0].completed_at).toBeNull();
    fake.failOn = null;
    expect(await run()).toEqual({ deleted: 1, failed: 0 });
  });

  test("does not delete someone who became staff", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    queue(PAST);
    fake.tables.organization_members[0].role = "org_admin";
    expect(await run()).toEqual({ deleted: 0, failed: 1 });
    expect(fake.calls).toEqual([]);
  });

  test("needs the cron secret and the flag", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    const call = (token: string) =>
      sweep(
        new Request("https://app.test/api/cron/account-deletions", {
          headers: { authorization: `Bearer ${token}` },
        })
      );
    expect((await call("wrong")).status).toBe(401);
    vi.stubEnv("HELP_DESK_ACCOUNT_DELETION_ENABLED", "false");
    expect(await (await call("s3cret")).json()).toEqual({ skipped: true });
  });
});
