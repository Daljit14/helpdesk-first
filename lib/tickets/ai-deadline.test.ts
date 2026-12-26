// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  event: vi.fn(),
  handoff: vi.fn(),
  requester: vi.fn(),
}));
vi.mock("./events", () => ({ event: mocks.event }));
vi.mock("./handoff", () => ({ completeUserHandoff: mocks.handoff }));
vi.mock("./notify", () => ({ notifyRequester: mocks.requester }));

import {
  getAiTicketDeadlineMinutes,
  handOffOverdueAiTickets,
} from "./ai-deadline";

const NOW = new Date("2027-01-10T12:00:00.000Z");
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
type Row = Record<string, unknown> & { id: string; status: string };

let tickets: Row[];
let runs: { ticket_id: string; status: string }[];
const ticket = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  organization_id: "org",
  user_id: "user",
  issue_title: "Wi-Fi",
  status: "AI Resolving",
  assigned_agent_id: null,
  ai_attempted_at: ago(31),
  created_at: ago(35),
  updated_at: ago(1),
  ...over,
});

/** Applies the filters for real, so a missing condition fails a test. */
function table(rows: Row[]) {
  const filters: ((row: Row) => boolean)[] = [];
  let patch: Partial<Row> | null = null;
  const where = (filter: (row: Row) => boolean) => {
    filters.push(filter);
    return chain;
  };
  const run = () => {
    const found = rows.filter((row) => filters.every((f) => f(row)));
    if (patch) found.forEach((row) => Object.assign(row, patch));
    return found.map((row) => ({ ...row }));
  };
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    update: (values: Partial<Row>) => {
      patch = values;
      return chain;
    },
    eq: (key: string, value: unknown) => where((row) => row[key] === value),
    is: (key: string, value: unknown) =>
      where((row) => (row[key] ?? null) === value),
    in: (key: string, values: unknown[]) =>
      where((row) => values.includes(row[key])),
    lt: (key: string, value: string) =>
      where((row) => String(row[key]) < value),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: <T>(resolve: (value: { data: Row[]; error: null }) => T) =>
      Promise.resolve({ data: run(), error: null }).then(resolve),
  };
  return chain;
}
const sweep = () =>
  handOffOverdueAiTickets(
    {
      from: (name: string) =>
        table(name === "tickets" ? tickets : (runs as unknown as Row[])),
    } as unknown as SupabaseClient,
    NOW
  );
const status = (id: string) => tickets.find((row) => row.id === id)?.status;

beforeEach(() => {
  vi.clearAllMocks();
  runs = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AI time limit", () => {
  test("hands an overdue ticket to a person and tells both sides", async () => {
    tickets = [ticket("late")];
    expect(await sweep()).toEqual({ handedOff: 1, failed: 0 });
    expect(tickets[0]).toMatchObject({
      status: "Needs Human",
      handoff_reason: "ai_time_limit",
    });
    expect(mocks.handoff).toHaveBeenCalledWith("late");
    expect(mocks.requester).toHaveBeenCalledOnce();
    expect(await sweep()).toEqual({ handedOff: 0, failed: 0 });
  });

  test("leaves every other ticket alone", async () => {
    tickets = [
      ticket("on-time", { ai_attempted_at: ago(29) }),
      ticket("waiting-for-user", { status: "Waiting for User" }),
      ticket("has-a-person", { assigned_agent_id: "staff" }),
      ticket("resolved", { status: "Resolved" }),
      ticket("fix-running"),
      ticket("just-resumed", { status: "AI Reviewing" }),
    ];
    const before = structuredClone(tickets);
    runs = [{ ticket_id: "fix-running", status: "executing" }];
    expect(await sweep()).toEqual({ handedOff: 0, failed: 0 });
    expect(tickets).toEqual(before);
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  test("catches a ticket whose review never finished", async () => {
    tickets = [
      ticket("stuck", {
        status: "AI Reviewing",
        ai_attempted_at: null,
        updated_at: ago(40),
      }),
    ];
    await sweep();
    expect(status("stuck")).toBe("Needs Human");
  });

  test("one failure doesn't stop the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    tickets = [ticket("a"), ticket("b")];
    mocks.handoff.mockRejectedValueOnce(new Error("down"));
    expect(await sweep()).toEqual({ handedOff: 2, failed: 1 });
    expect(status("b")).toBe("Needs Human");
  });

  test("keeps the limit within sane bounds", () => {
    expect(getAiTicketDeadlineMinutes()).toBe(30);
    for (const [value, minutes] of [
      ["10", 10],
      ["1", 30],
      ["9999", 30],
      ["soon", 30],
    ] as const) {
      vi.stubEnv("HELP_DESK_AI_TICKET_DEADLINE_MINUTES", value);
      expect(getAiTicketDeadlineMinutes()).toBe(minutes);
    }
  });
});
