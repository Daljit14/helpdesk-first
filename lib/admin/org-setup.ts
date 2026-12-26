import {
  isDeviceAgentEnabled,
  isKnowledgeGovernanceEnabled,
  isOrgEnvironmentEnabled,
} from "./flags";
import { isConnectorKeyValid } from "@/lib/security/connector-key";
import { createAdminClient } from "@/lib/supabase/admin";

export type SetupStatus = "done" | "todo" | "problem" | "unknown" | "locked";
export type SetupStep = {
  id: "people" | "accounts" | "computers" | "environment" | "guides";
  title: string;
  unlocks: string;
  status: SetupStatus;
  detail: string;
  href: string;
  action: string;
};

/** null means the value could not be read, which is never shown as done. */
export type SetupFacts = {
  members: number | null;
  verifiedDomains: number | null;
  connector:
    | { state: "none" }
    | { state: "found"; provider: string; active: boolean; healthy: boolean }
    | null;
  activeDevices: number | null;
  environment: "none" | "draft" | "confirmed" | null;
  approvedGuides: number | null;
  available: {
    accounts: boolean;
    computers: boolean;
    environment: boolean;
    guides: boolean;
  };
};

const UNREADABLE = "Could not check this right now. Reload the page.";
const LOCKED = "Not switched on for this site yet. Nothing for you to do.";
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

function peopleState(facts: SetupFacts): [SetupStatus, string] {
  if (facts.members === null || facts.verifiedDomains === null)
    return ["unknown", UNREADABLE];
  if (facts.verifiedDomains > 0)
    return [
      "done",
      `${plural(facts.verifiedDomains, "email domain")} verified, ${plural(facts.members, "person").replace("persons", "people")}.`,
    ];
  if (facts.members > 1)
    return [
      "done",
      `${facts.members} people added. Verify your email domain so others can join by themselves.`,
    ];
  return [
    "todo",
    "Only you so far. Invite people or verify your email domain.",
  ];
}

function accountsState(facts: SetupFacts): [SetupStatus, string] {
  if (!facts.available.accounts) return ["locked", LOCKED];
  if (!facts.connector) return ["unknown", UNREADABLE];
  if (facts.connector.state === "none") return ["todo", "Not connected."];
  const name =
    facts.connector.provider === "google"
      ? "Google Workspace"
      : "Microsoft 365";
  if (facts.connector.active && facts.connector.healthy)
    return ["done", `${name} is connected and passed its last test.`];
  if (facts.connector.active)
    return ["problem", `${name} is saved but hasn't passed a test.`];
  return ["problem", `${name} is saved but not working. Test it again.`];
}

function computersState(facts: SetupFacts): [SetupStatus, string] {
  if (!facts.available.computers) return ["locked", LOCKED];
  if (facts.activeDevices === null) return ["unknown", UNREADABLE];
  return facts.activeDevices > 0
    ? ["done", `${plural(facts.activeDevices, "computer")} connected.`]
    : ["todo", "No computers connected."];
}

function environmentState(facts: SetupFacts): [SetupStatus, string] {
  if (!facts.available.environment) return ["locked", LOCKED];
  if (facts.environment === null) return ["unknown", UNREADABLE];
  if (facts.environment === "confirmed") return ["done", "Confirmed."];
  return facts.environment === "draft"
    ? ["todo", "Draft saved. Confirm it so the AI can use it."]
    : ["todo", "Nothing entered yet."];
}

function guidesState(facts: SetupFacts): [SetupStatus, string] {
  if (!facts.available.guides) return ["locked", LOCKED];
  if (facts.approvedGuides === null) return ["unknown", UNREADABLE];
  return facts.approvedGuides > 0
    ? ["done", `${plural(facts.approvedGuides, "guide")} of your own approved.`]
    : ["todo", "None of your own yet. The built-in guides already work."];
}

export function buildSetupSteps(facts: SetupFacts): SetupStep[] {
  const step = (
    base: Omit<SetupStep, "status" | "detail">,
    [status, detail]: [SetupStatus, string]
  ): SetupStep => ({ ...base, status, detail });
  return [
    step(
      {
        id: "people",
        title: "Add your people",
        unlocks: "Students and staff can sign in and open tickets.",
        href: "/admin/organization",
        action: "Add people",
      },
      peopleState(facts)
    ),
    step(
      {
        id: "accounts",
        title: "Connect Microsoft 365 or Google Workspace",
        unlocks: "Help with passwords, locked accounts and sign-in problems.",
        href: "/admin/connectors",
        action: "Connect accounts",
      },
      accountsState(facts)
    ),
    step(
      {
        id: "computers",
        title: "Connect your computers",
        unlocks: "Checks and fixes for Wi-Fi, printers, sound and storage.",
        href: "/admin/devices",
        action: "Connect a computer",
      },
      computersState(facts)
    ),
    step(
      {
        id: "environment",
        title: "Tell the AI what you use",
        unlocks:
          "Right answers first time for your VPN, printers and approved apps.",
        href: "/admin/environment",
        action: "Enter details",
      },
      environmentState(facts)
    ),
    step(
      {
        id: "guides",
        title: "Add your own guides",
        unlocks: "Answers that follow your school's or company's rules.",
        href: "/admin/knowledge",
        action: "Add a guide",
      },
      guidesState(facts)
    ),
  ];
}

/** Steps that aren't switched on here don't count against the organization. */
export function setupProgress(steps: SetupStep[]): {
  done: number;
  total: number;
} {
  const open = steps.filter((step) => step.status !== "locked");
  return {
    done: open.filter((step) => step.status === "done").length,
    total: open.length,
  };
}

type Counted = { count: number | null; error: unknown };

export async function loadSetupFacts(
  organizationId: string
): Promise<SetupFacts> {
  const admin = createAdminClient();
  const available = {
    accounts: isConnectorKeyValid(),
    computers: isDeviceAgentEnabled(),
    environment: isOrgEnvironmentEnabled(),
    guides: isKnowledgeGovernanceEnabled(),
  };
  const rows = (table: string, column: string) =>
    admin
      .from(table)
      .select(column, { count: "exact", head: true })
      .eq("organization_id", organizationId);
  const count = async (query: PromiseLike<Counted>): Promise<number | null> => {
    try {
      const result = await query;
      return result.error ? null : result.count;
    } catch {
      return null;
    }
  };
  const readConnector = async (): Promise<SetupFacts["connector"]> => {
    try {
      const { data, error } = await admin
        .from("organization_connectors_public")
        .select("provider,status,last_health_ok")
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (error) return null;
      return data
        ? {
            state: "found",
            provider: String(data.provider),
            active: data.status === "active",
            healthy: data.last_health_ok === true,
          }
        : { state: "none" };
    } catch {
      return null;
    }
  };
  const readEnvironment = async (): Promise<SetupFacts["environment"]> => {
    if (!available.environment) return "none";
    try {
      const { data, error } = await admin
        .from("org_environment_profile")
        .select("status")
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (error) return null;
      if (!data) return "none";
      return data.status === "confirmed" ? "confirmed" : "draft";
    } catch {
      return null;
    }
  };
  const [
    members,
    verifiedDomains,
    connector,
    activeDevices,
    environment,
    approvedGuides,
  ] = await Promise.all([
    count(rows("organization_members", "user_id")),
    count(rows("organization_domains", "id").eq("verified", true)),
    readConnector(),
    available.computers
      ? count(rows("devices", "id").eq("status", "active"))
      : 0,
    readEnvironment(),
    available.guides
      ? count(rows("knowledge_guides", "id").eq("status", "approved"))
      : 0,
  ]);
  return {
    members,
    verifiedDomains,
    connector,
    activeDevices,
    environment,
    approvedGuides,
    available,
  };
}
