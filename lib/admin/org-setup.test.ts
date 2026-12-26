import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  results: {} as Record<string, unknown>,
  filters: [] as unknown[][],
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const result = mocks.results[table] ?? { data: null, count: 0 };
      const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => {
          mocks.filters.push([table, ...args]);
          return chain;
        },
        maybeSingle: async () => result,
        then: (resolve: (value: unknown) => void) => resolve(result),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/security/connector-key", () => ({
  isConnectorKeyValid: () => true,
}));

import {
  buildSetupSteps,
  loadSetupFacts,
  setupProgress,
  type SetupFacts,
} from "./org-setup";

const empty: SetupFacts = {
  members: 1,
  verifiedDomains: 0,
  connector: { state: "none" },
  activeDevices: 0,
  environment: "none",
  approvedGuides: 0,
  available: {
    accounts: true,
    computers: true,
    environment: true,
    guides: true,
  },
};
const statuses = (facts: Partial<SetupFacts>) =>
  buildSetupSteps({ ...empty, ...facts }).map((step) => step.status);

beforeEach(() => {
  mocks.results = {};
  mocks.filters = [];
  for (const flag of [
    "DEVICE_AGENT",
    "ORG_ENVIRONMENT",
    "KNOWLEDGE_GOVERNANCE",
  ])
    vi.stubEnv(`HELP_DESK_${flag}_ENABLED`, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("organization setup", () => {
  test("a new organization has everything to do", () => {
    expect(statuses({})).toEqual(["todo", "todo", "todo", "todo", "todo"]);
    expect(setupProgress(buildSetupSteps(empty))).toEqual({
      done: 0,
      total: 5,
    });
  });

  test("a connected organization is done", () => {
    expect(
      statuses({
        verifiedDomains: 1,
        connector: {
          state: "found",
          provider: "google",
          active: true,
          healthy: true,
        },
        activeDevices: 3,
        environment: "confirmed",
        approvedGuides: 1,
      })
    ).toEqual(["done", "done", "done", "done", "done"]);
  });

  test("a saved connection that hasn't passed a test is not done", () => {
    for (const [active, healthy] of [
      [true, false],
      [false, true],
    ])
      expect(
        statuses({
          connector: { state: "found", provider: "entra", active, healthy },
        })[1]
      ).toBe("problem");
  });

  test("a draft profile still needs confirming", () => {
    expect(statuses({ environment: "draft" })[3]).toBe("todo");
  });

  test("what can't be read is never shown as done", () => {
    expect(
      statuses({
        members: null,
        connector: null,
        activeDevices: null,
        environment: null,
        approvedGuides: null,
      })
    ).toEqual(Array(5).fill("unknown"));
  });

  test("steps not switched on don't count", () => {
    const steps = buildSetupSteps({
      ...empty,
      available: { ...empty.available, computers: false, environment: false },
    });
    expect(steps[2].status).toBe("locked");
    expect(setupProgress(steps).total).toBe(3);
  });

  test("reads only this organization's rows", async () => {
    mocks.results = {
      organization_members: { count: 4 },
      organization_connectors_public: {
        data: { provider: "entra", status: "active", last_health_ok: true },
      },
      devices: { count: null, error: new Error("offline") },
      org_environment_profile: { data: { status: "confirmed" } },
    };
    const facts = await loadSetupFacts("org-1");
    expect(facts).toMatchObject({
      members: 4,
      connector: { state: "found", active: true, healthy: true },
      activeDevices: null,
      environment: "confirmed",
    });
    const scoped = mocks.filters
      .filter(([, column]) => column === "organization_id")
      .map(([table, , value]) => [table, value]);
    expect(scoped).toHaveLength(6);
    expect(scoped.every(([, value]) => value === "org-1")).toBe(true);
  });
});
