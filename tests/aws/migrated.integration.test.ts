// @vitest-environment node
// After a rehearsal load: every migrated account keeps its UUID and signs in
// with its old password. Needs MIGRATED_ACCOUNTS, a JSON file of synthetic
// [{ id, email, password }] rows.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { createServerAuthClient } from "@/lib/backend/auth";

const file = process.env.MIGRATED_ACCOUNTS;

test.skipIf(!file)(
  "migrated accounts sign in with their old password",
  async () => {
    vi.stubEnv("HELP_DESK_AUTH_SECRET", "test-secret-test-secret-test-secret");
    const accounts = JSON.parse(readFileSync(file!, "utf8")) as {
      id: string;
      email: string;
      password: string;
    }[];
    expect(accounts.length).toBeGreaterThan(0);
    for (const account of accounts) {
      const jar = new Map<string, string>();
      const auth = createServerAuthClient({
        get: (name) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
        set: (name, value) => jar.set(name, value),
      });
      const bad = await auth.signInWithPassword({
        ...account,
        password: "Nope-1234",
      });
      expect(bad.error).toBeTruthy();
      const good = await auth.signInWithPassword(account);
      expect(good.error).toBeNull();
      expect(good.data.user?.id).toBe(account.id);
    }
  }
);
