import { createHmac } from "node:crypto";
import {
  dispatchPending,
  outboxIdempotencyKey,
} from "@/lib/notifications/dispatch";
import type { EmailInput, EmailResult } from "@/lib/notifications/email";
import {
  suppressionsFromResendEvent,
  verifyResendWebhook,
} from "@/lib/notifications/email-webhook";
import {
  buildOutboxRows,
  type EnqueueInput,
  type PreferenceRow,
} from "@/lib/notifications/enqueue";
import {
  EMAIL_PREFERENCE_CASE_IDS,
  OUTBOX_DELIVERY_CASE_IDS,
} from "./email-delivery-cases";

export { EMAIL_PREFERENCE_CASE_IDS, OUTBOX_DELIVERY_CASE_IDS };

export type EmailDeliveryEvalCase = {
  caseId: string;
  suite: "outbox_delivery" | "email_preferences";
  emailDeliveryOk: boolean;
  detail?: string;
};

type Row = Record<string, unknown>;

/** Minimal in-memory stand-in for the Supabase query builder. */
class MemoryQuery {
  private filters: ((row: Row) => boolean)[] = [];
  private patch: Row | null = null;
  private max: number | null = null;
  constructor(private rows: Row[]) {}
  select() {
    return this;
  }
  order() {
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push((row) => row[key] === value);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[key]));
    return this;
  }
  lte(key: string, value: string) {
    this.filters.push((row) => String(row[key]) <= value);
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  update(patch: Row) {
    this.patch = patch;
    return this;
  }
  private run() {
    const matched = this.rows.filter((row) =>
      this.filters.every((filter) => filter(row))
    );
    if (this.patch) for (const row of matched) Object.assign(row, this.patch);
    return {
      data: this.max === null ? matched : matched.slice(0, this.max),
      error: null,
    };
  }
  maybeSingle() {
    const { data } = this.run();
    return Promise.resolve({ data: data[0] ?? null, error: null });
  }
  then<T>(resolve: (value: { data: Row[]; error: null }) => T) {
    return Promise.resolve(this.run()).then(resolve);
  }
}

function memoryAdmin(tables: Record<string, Row[]>) {
  return {
    from: (table: string) => new MemoryQuery((tables[table] ??= [])),
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: { id, email: `${id}@example.com`, user_metadata: {} },
          },
          error: null,
        }),
      },
    },
  };
}

const PAST = "2000-01-01T00:00:00.000Z";

const INPUT: EnqueueInput = {
  organizationId: "org-1",
  ticketId: "t1",
  eventType: "reply.public",
  recipientUserIds: ["u1"],
  subject: "New reply",
  body: "Support replied to your ticket.",
  url: "/tickets/t1",
  dedupeKey: "reply:c1",
};

function outbox(preferences: PreferenceRow[] = [], input = INPUT): Row[] {
  return buildOutboxRows(input, preferences).map((row, index) => ({
    ...row,
    id: `n${index + 1}`,
    status: "pending",
    attempts: 0,
    next_attempt_at: PAST,
    created_at: PAST,
  }));
}

function harness(rows: Row[], extra: Record<string, Row[]> = {}) {
  const tables = { notification_outbox: rows, ...extra };
  const emails: EmailInput[] = [];
  const pushes: string[] = [];
  let results: EmailResult[] = [];
  const deps = {
    admin: memoryAdmin(tables) as never,
    sendEmail: async (input: EmailInput) => {
      emails.push(input);
      return results.shift() ?? { ok: true, provider: "resend" as const };
    },
    sendPush: async (userId: string) => {
      pushes.push(userId);
      return { sent: 1, failed: 0 };
    },
  };
  return {
    tables,
    emails,
    pushes,
    queue: (...next: EmailResult[]) => {
      results = next;
    },
    dispatch: () => dispatchPending({ deps }),
  };
}

const emailRows = (rows: Row[]) =>
  rows.filter((row) => row.channel === "email");

function signed(secret: string, id: string, timestamp: string, body: string) {
  return `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64")}`;
}

type Check = () => Promise<boolean> | boolean;

const OUTBOX_CHECKS: Record<(typeof OUTBOX_DELIVERY_CASE_IDS)[number], Check> =
  {
    outbox_once_concurrent_dispatch: async () => {
      const h = harness(emailRows(outbox()));
      await Promise.all([h.dispatch(), h.dispatch(), h.dispatch()]);
      return (
        h.emails.length === 1 &&
        h.tables.notification_outbox[0].status === "sent"
      );
    },
    outbox_once_retry_reuses_idempotency_key: async () => {
      const h = harness(emailRows(outbox()));
      h.queue({ ok: false, error: "retryable:resend 503" });
      const first = await h.dispatch();
      const row = h.tables.notification_outbox[0];
      const backedOff =
        row.status === "failed" && String(row.next_attempt_at) > PAST;
      row.next_attempt_at = PAST;
      await h.dispatch();
      await h.dispatch();
      const key = outboxIdempotencyKey(String(row.id));
      return (
        first.failed === 1 &&
        backedOff &&
        row.status === "sent" &&
        h.emails.length === 2 &&
        h.emails.every((email) => email.idempotencyKey === key)
      );
    },
    outbox_once_sent_not_resent: async () => {
      const rows = emailRows(outbox());
      rows[0].status = "sent";
      const h = harness(rows);
      await h.dispatch();
      return h.emails.length === 0;
    },
    outbox_once_permanent_failure_dead: async () => {
      const h = harness(emailRows(outbox()));
      h.queue({ ok: false, error: "permanent:resend 422" });
      await h.dispatch();
      await h.dispatch();
      return (
        h.emails.length === 1 &&
        h.tables.notification_outbox[0].status === "dead"
      );
    },
    outbox_once_dedupe_keys_stable: () => {
      const input = { ...INPUT, recipientUserIds: ["u1", "u2", "u1"] };
      const first = buildOutboxRows(input, []).map((row) => row.dedupe_key);
      const second = buildOutboxRows(input, []).map((row) => row.dedupe_key);
      return (
        first.length === 4 &&
        new Set(first).size === first.length &&
        JSON.stringify(first) === JSON.stringify(second)
      );
    },
  };

const PREFERENCE_CHECKS: Record<
  (typeof EMAIL_PREFERENCE_CASE_IDS)[number],
  Check
> = {
  email_prefs_enqueue_skips_disabled_email: () => {
    const rows = buildOutboxRows(INPUT, [
      { user_id: "u1", email_enabled: false, push_enabled: true },
    ]);
    return rows.length === 1 && rows[0].channel === "push";
  },
  email_prefs_default_on: () => {
    const channels = buildOutboxRows(INPUT, [])
      .map((row) => row.channel)
      .sort();
    return JSON.stringify(channels) === '["email","push"]';
  },
  email_prefs_dispatch_rechecks_opt_out: async () => {
    const h = harness(emailRows(outbox()), {
      notification_preferences: [
        { user_id: "u1", email_enabled: false, push_enabled: true },
      ],
    });
    const result = await h.dispatch();
    const recovery = harness(
      emailRows(outbox()).map((row) => ({
        ...row,
        event_type: "identity.recovery_link",
      })),
      {
        notification_preferences: [
          { user_id: "u1", email_enabled: false, push_enabled: true },
        ],
      }
    );
    await recovery.dispatch();
    return (
      result.skipped === 1 &&
      h.emails.length === 0 &&
      h.tables.notification_outbox[0].status === "skipped" &&
      recovery.emails.length === 1
    );
  },
  email_prefs_suppressed_address_skipped: async () => {
    const h = harness(emailRows(outbox()), {
      email_suppressions: [{ email: "u1@example.com", reason: "bounce" }],
    });
    await h.dispatch();
    return (
      h.emails.length === 0 &&
      h.tables.notification_outbox[0].status === "skipped"
    );
  },
  email_prefs_push_unaffected_by_email_opt_out: async () => {
    const h = harness(outbox(), {
      notification_preferences: [
        { user_id: "u1", email_enabled: false, push_enabled: true },
      ],
    });
    const result = await h.dispatch();
    return (
      h.emails.length === 0 &&
      h.pushes.length === 1 &&
      result.sent === 1 &&
      result.skipped === 1
    );
  },
  email_prefs_bounce_and_complaint_suppress: () => {
    const data = { email_id: "msg_1", to: ["Person@Example.com"] };
    const hard = suppressionsFromResendEvent(
      {
        type: "email.bounced",
        data: { ...data, bounce: { type: "Permanent" } },
      },
      "evt_1"
    );
    const soft = ["Transient", "Temporary", "Undetermined"].flatMap((type) =>
      suppressionsFromResendEvent(
        { type: "email.bounced", data: { ...data, bounce: { type } } },
        "evt_2"
      )
    );
    const complaint = suppressionsFromResendEvent(
      { type: "email.complained", data },
      "evt_3"
    );
    const delivered = suppressionsFromResendEvent(
      { type: "email.delivered", data },
      "evt_4"
    );
    return (
      hard.length === 1 &&
      hard[0].email === "person@example.com" &&
      hard[0].reason === "bounce" &&
      soft.length === 0 &&
      complaint[0]?.reason === "complaint" &&
      delivered.length === 0
    );
  },
  email_prefs_webhook_requires_signature: () => {
    const secret = `whsec_${Buffer.from("benchmark-secret").toString("base64")}`;
    const nowMs = 1_800_000_000_000;
    const timestamp = String(nowMs / 1000);
    const body = '{"type":"email.bounced"}';
    const signature = signed(secret, "msg_1", timestamp, body);
    const verify = (
      overrides: Partial<Parameters<typeof verifyResendWebhook>[0]>
    ) =>
      verifyResendWebhook({
        secret,
        id: "msg_1",
        timestamp,
        signature,
        body,
        nowMs,
        ...overrides,
      });
    return (
      verify({}) &&
      verify({ signature: `v1,bogus ${signature}` }) &&
      !verify({ body: '{"type":"email.complained"}' }) &&
      !verify({ signature: null }) &&
      !verify({ nowMs: nowMs + 10 * 60_000 }) &&
      !verify({ secret: `whsec_${Buffer.from("other").toString("base64")}` })
    );
  },
};

async function runChecks(
  suite: EmailDeliveryEvalCase["suite"],
  checks: Record<string, Check>
): Promise<EmailDeliveryEvalCase[]> {
  const cases: EmailDeliveryEvalCase[] = [];
  for (const [caseId, check] of Object.entries(checks)) {
    try {
      cases.push({ caseId, suite, emailDeliveryOk: await check() });
    } catch (error) {
      cases.push({
        caseId,
        suite,
        emailDeliveryOk: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return cases;
}

export async function runEmailDeliveryEvalCases(): Promise<
  EmailDeliveryEvalCase[]
> {
  return [
    ...(await runChecks("outbox_delivery", OUTBOX_CHECKS)),
    ...(await runChecks("email_preferences", PREFERENCE_CHECKS)),
  ];
}
