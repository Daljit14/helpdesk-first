import { readOrderedSql } from "@/lib/sql-ledger/files";
import { createSupabaseStubDb } from "@/lib/sql-ledger/pglite";
import {
  AUTHENTICATED_DEFINER_RPCS,
  DB_SECURITY_CASE_IDS,
  RPC_CROSS_TENANT_CASE_IDS,
  TICKET_RPC_CALLS,
} from "./db-security-cases";

export { DB_SECURITY_CASE_IDS, RPC_CROSS_TENANT_CASE_IDS };

export type DbSecurityEvalCase = {
  caseId: string;
  suite: "db_security" | "rpc_cross_tenant";
  dbSecurityOk: boolean;
  detail?: string;
};

/** Supabase grants these on every new public object; the stub must too. */
const SUPABASE_DEFAULT_GRANTS = `
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

const ORG_ONE = "00000000-0000-4000-8000-000000000001";
const ORG_TWO = "00000000-0000-4000-8000-000000000002";
const OWNER = "00000000-0000-4000-8000-0000000000a1";
const NEIGHBOUR = "00000000-0000-4000-8000-0000000000b1";
const OUTSIDER = "00000000-0000-4000-8000-0000000000c1";
const DOMAIN_USER = "00000000-0000-4000-8000-0000000000d1";
const INVITEE = "00000000-0000-4000-8000-0000000000e1";
const TICKET = "00000000-0000-4000-8000-00000000f001";
const CONTROL_TICKET = "00000000-0000-4000-8000-00000000f002";

const USERS: Record<string, string> = {
  [OWNER]: "owner@one.test",
  [NEIGHBOUR]: "neighbour@one.test",
  [OUTSIDER]: "outsider@two.test",
  [DOMAIN_USER]: "new@one.test",
  [INVITEE]: "invitee@one.test",
};

const SEED = `
insert into auth.users (id, email) values
  ('${OWNER}', '${USERS[OWNER]}'),
  ('${NEIGHBOUR}', '${USERS[NEIGHBOUR]}'),
  ('${OUTSIDER}', '${USERS[OUTSIDER]}'),
  ('${DOMAIN_USER}', '${USERS[DOMAIN_USER]}'),
  ('${INVITEE}', '${USERS[INVITEE]}');
insert into public.organizations (id, name) values
  ('${ORG_ONE}', 'Org one'), ('${ORG_TWO}', 'Org two');
insert into public.organization_members (organization_id, user_id, role) values
  ('${ORG_ONE}', '${OWNER}', 'requester'),
  ('${ORG_ONE}', '${NEIGHBOUR}', 'requester'),
  ('${ORG_TWO}', '${OUTSIDER}', 'org_admin');
insert into public.organization_domains (organization_id, domain, verified)
  values ('${ORG_ONE}', 'one.test', true);
insert into public.organization_invitations
  (organization_id, email, role, token_hash, invited_by)
  values ('${ORG_ONE}', '${USERS[INVITEE]}', 'support_agent',
    encode(extensions.digest('invite-token', 'sha256'), 'hex'), '${OWNER}');
insert into public.tickets
  (id, user_id, organization_id, issue_id, issue_title, message, status)
  values
  ('${TICKET}', '${OWNER}', '${ORG_ONE}', 'wifi-not-connecting', 'Wi-Fi', 'No Wi-Fi', 'Resolved'),
  ('${CONTROL_TICKET}', '${OWNER}', '${ORG_ONE}', 'wifi-not-connecting', 'Wi-Fi', 'No Wi-Fi', 'Open');
`;

let cached: Promise<DbSecurityEvalCase[]> | undefined;

/** The SQL files only change between processes, so one run per process suffices. */
export function runDbSecurityEvalCases(): Promise<DbSecurityEvalCase[]> {
  cached ??= evaluateDbSecurity();
  return cached;
}

async function evaluateDbSecurity(): Promise<DbSecurityEvalCase[]> {
  const cases: DbSecurityEvalCase[] = [];
  const push = (
    suite: DbSecurityEvalCase["suite"],
    caseId: string,
    problems: string[]
  ) =>
    cases.push({
      caseId,
      suite,
      dbSecurityOk: problems.length === 0,
      ...(problems.length ? { detail: problems.slice(0, 5).join("; ") } : {}),
    });
  const { db, apply } = await createSupabaseStubDb();
  const names = async (sql: string) =>
    (await db.query<{ name: string }>(sql)).rows.map((row) => row.name).sort();

  /** Runs `sql` as a Supabase API role; returns the error message, if any. */
  const asRole = async (
    user: string | null,
    sql: string,
    params: unknown[] = []
  ): Promise<{ error?: string; rows: Record<string, unknown>[] }> => {
    const claims = user
      ? { sub: user, email: USERS[user], role: "authenticated" }
      : { role: "anon" };
    await db.query(
      `select set_config('request.jwt.claim.sub', $1, false),
        set_config('request.jwt.claims', $2, false)`,
      [user ?? "", JSON.stringify(claims)]
    );
    await db.exec(`set role ${user ? "authenticated" : "anon"};`);
    try {
      return { rows: (await db.query(sql, params)).rows as never };
    } catch (error) {
      return { error: (error as Error).message, rows: [] };
    } finally {
      await db.exec("reset role;");
    }
  };

  try {
    await db.exec(SUPABASE_DEFAULT_GRANTS);
    for (const { file, sql } of readOrderedSql()) {
      try {
        await apply(sql);
      } catch (error) {
        const detail = `${file} failed: ${(error as Error).message}`;
        for (const caseId of DB_SECURITY_CASE_IDS)
          push("db_security", caseId, [detail]);
        for (const caseId of RPC_CROSS_TENANT_CASE_IDS)
          push("rpc_cross_tenant", caseId, [detail]);
        return cases;
      }
    }

    const publicFns = `from pg_catalog.pg_proc where pronamespace = 'public'::regnamespace`;
    push(
      "db_security",
      "db_security_no_anon_security_definer",
      (
        await names(
          `select proname as name ${publicFns} and prosecdef
            and has_function_privilege('anon', oid, 'EXECUTE')`
        )
      ).map((name) => `anon can execute ${name}`)
    );
    push(
      "db_security",
      "db_security_trigger_functions_not_callable",
      (
        await names(
          `select proname as name ${publicFns}
            and prorettype = 'trigger'::regtype
            and (has_function_privilege('anon', oid, 'EXECUTE')
              or has_function_privilege('authenticated', oid, 'EXECUTE'))`
        )
      ).map((name) => `${name} is callable`)
    );
    push(
      "db_security",
      "db_security_search_path_pinned",
      (
        await names(
          `select proname as name ${publicFns}
            and not coalesce((select bool_or(setting like 'search_path=%')
              from unnest(proconfig) setting), false)`
        )
      ).map((name) => `${name} has a mutable search_path`)
    );
    const authenticated = await names(
      `select proname as name ${publicFns} and prosecdef
        and has_function_privilege('authenticated', oid, 'EXECUTE')`
    );
    push("db_security", "db_security_authenticated_rpcs_allowlisted", [
      ...authenticated
        .filter((name) => !AUTHENTICATED_DEFINER_RPCS.includes(name))
        .map((name) => `authenticated can execute ${name}`),
      ...AUTHENTICATED_DEFINER_RPCS.filter(
        (name) => !authenticated.includes(name)
      ).map((name) => `authenticated cannot execute ${name}`),
    ]);
    const anonReads: string[] = [];
    for (const table of await names(
      `select relname as name from pg_catalog.pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r'
          and relrowsecurity`
    )) {
      const result = await asRole(
        null,
        `select count(*)::int as n from public.${table}`
      );
      // A revoked table grant is intended; a policy that errors is not.
      if (result.error && !/permission denied for table/i.test(result.error))
        anonReads.push(`${table}: ${result.error}`);
    }
    push("db_security", "db_security_anon_reads_do_not_fail", anonReads);

    await db.exec(SEED);
    const snapshot = async () =>
      JSON.stringify(
        (
          await db.query(
            `select to_jsonb(t) as row,
              (select count(*) from public.ticket_step_outcomes s
                where s.ticket_id = t.id)::int as outcomes
              from public.tickets t where id = $1`,
            [TICKET]
          )
        ).rows
      );

    const control = await asRole(
      OWNER,
      `select ${TICKET_RPC_CALLS.escalate_ticket}`,
      [CONTROL_TICKET]
    );
    const escalated = (
      await db.query<{ escalated: boolean }>(
        "select escalated from public.tickets where id = $1",
        [CONTROL_TICKET]
      )
    ).rows[0]?.escalated;
    push(
      "rpc_cross_tenant",
      "rpc_cross_tenant_owner_control",
      control.error
        ? [`owner escalate failed: ${control.error}`]
        : escalated
          ? []
          : ["owner escalate had no effect"]
    );

    for (const [name, call] of Object.entries(TICKET_RPC_CALLS)) {
      const problems: string[] = [];
      for (const [label, user] of [
        ["other user", NEIGHBOUR],
        ["other org", OUTSIDER],
      ] as const) {
        const before = await snapshot();
        const result = await asRole(user, `select ${call}`, [TICKET]);
        if (!result.error) problems.push(`${label} call succeeded`);
        if ((await snapshot()) !== before)
          problems.push(`${label} changed the ticket`);
      }
      push("rpc_cross_tenant", `rpc_cross_tenant_${name}`, problems);
    }

    const helpers = await asRole(
      OUTSIDER,
      `select public.is_org_member($1) as member,
        public.is_org_staff($1) as staff, public.is_org_admin($1) as admin,
        public.is_org_admin($2) as own_admin`,
      [ORG_ONE, ORG_TWO]
    );
    const flags = helpers.rows[0] ?? {};
    push(
      "rpc_cross_tenant",
      "rpc_cross_tenant_is_org_helpers",
      helpers.error
        ? [helpers.error]
        : [
            ...["member", "staff", "admin"]
              .filter((key) => flags[key] !== false)
              .map((key) => `outsider is_org_${key} of another org`),
            ...(flags.own_admin === true ? [] : ["own-org admin not seen"]),
          ]
    );

    const membership = async (user: string) =>
      (
        await db.query(
          `select 1 from public.organization_members
            where organization_id = $1 and user_id = $2`,
          [ORG_ONE, user]
        )
      ).rows.length > 0;
    const invite = await asRole(
      OUTSIDER,
      "select public.accept_invitation('invite-token')"
    );
    const ownInvite = await asRole(
      INVITEE,
      "select public.accept_invitation('invite-token') as org"
    );
    push("rpc_cross_tenant", "rpc_cross_tenant_accept_invitation", [
      ...(/invalid or expired/i.test(invite.error ?? "")
        ? []
        : [`outsider: ${invite.error ?? "accepted another email's invite"}`]),
      ...((await membership(OUTSIDER)) ? ["outsider joined org one"] : []),
      ...(ownInvite.rows[0]?.org === ORG_ONE && (await membership(INVITEE))
        ? []
        : [`invitee could not accept: ${ownInvite.error ?? "no org"}`]),
    ]);

    const outsiderClaim = await asRole(
      OUTSIDER,
      "select public.claim_domain_membership() as org"
    );
    const domainClaim = await asRole(
      DOMAIN_USER,
      "select public.claim_domain_membership() as org"
    );
    push("rpc_cross_tenant", "rpc_cross_tenant_claim_domain_membership", [
      ...(outsiderClaim.error ? [outsiderClaim.error] : []),
      ...((await membership(OUTSIDER)) ? ["outsider claimed org one"] : []),
      ...(domainClaim.rows[0]?.org === ORG_ONE
        ? []
        : [`domain user not matched: ${domainClaim.error ?? "no org"}`]),
    ]);

    const anonDenied: string[] = [];
    const before = await snapshot();
    for (const call of [
      ...Object.values(TICKET_RPC_CALLS),
      "public.accept_invitation('invite-token')",
      "public.claim_domain_membership()",
      `public.is_org_member('${ORG_ONE}')`,
      `public.is_org_staff('${ORG_ONE}')`,
      `public.is_org_admin('${ORG_ONE}')`,
    ]) {
      const result = await asRole(
        null,
        `select ${call}`,
        call.includes("$1") ? [TICKET] : []
      );
      if (!/permission denied/i.test(result.error ?? ""))
        anonDenied.push(`anon ${call}: ${result.error ?? "allowed"}`);
    }
    if ((await snapshot()) !== before) anonDenied.push("anon changed ticket");
    push("rpc_cross_tenant", "rpc_cross_tenant_anon_denied", anonDenied);
  } finally {
    await db.close();
  }
  return cases;
}
