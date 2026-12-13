// @vitest-environment node

import { describe, expect, test } from "vitest";
import {
  DB_SECURITY_CASE_IDS,
  RPC_CROSS_TENANT_CASE_IDS,
  runDbSecurityEvalCases,
} from "@/lib/autonomy/eval/benchmark/db-security";

describe("database security hardening against a Supabase-shaped database", () => {
  test("every case passes", async () => {
    const cases = await runDbSecurityEvalCases();
    expect(cases.map((entry) => entry.caseId)).toEqual([
      ...DB_SECURITY_CASE_IDS,
      ...RPC_CROSS_TENANT_CASE_IDS,
    ]);
    expect(cases.filter((entry) => !entry.dbSecurityOk)).toEqual([]);
  }, 180_000);
});
