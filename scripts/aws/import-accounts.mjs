// Give every migrated account a sign-in on the Amplify backend. Safe to rerun:
// it only touches accounts that have none yet.
//
//   AMPLIFY_BACKEND_URL, AWS_REGION and AWS credentials for the app's account
// Usage: node scripts/aws/import-accounts.mjs [--dry-run]
import { randomBytes } from "node:crypto";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

const url = process.env.AMPLIFY_BACKEND_URL?.replace(/\/$/, "");
if (!url) throw new Error("set AMPLIFY_BACKEND_URL");
const dryRun = process.argv.includes("--dry-run");
const db = createClient(url, {
  awsCredentialsProvider: fromNodeProviderChain(),
});
const identities = createServerAdmin({ baseUrl: `${url}/auth` });

const { data: rows, error } = await db
  .from("app_users")
  .select("id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data")
  .is("backend_user_id", null)
  .order("created_at")
  .limit(1000);
if (error) throw new Error(error.message);
console.log(`${rows.length} account(s) need a sign-in`);

let failed = 0;
for (const row of rows) {
  if (dryRun) continue;
  const meta = row.raw_user_meta_data ?? {};
  const providers = row.raw_app_meta_data?.providers ?? ["email"];
  const created = await identities.createUser({
    email: row.email,
    name: String(meta.full_name ?? meta.name ?? row.email.split("@")[0]),
    // Nobody sees this. It reserves a password slot that the person's own
    // password replaces at first sign-in (verify_legacy_password).
    ...(providers.includes("email")
      ? { password: randomBytes(48).toString("base64url") }
      : {}),
    data: { emailVerified: Boolean(row.email_confirmed_at) },
  });
  let backendId = created.data.user?.id;
  if (!backendId) {
    // An earlier run may have stopped between the two writes.
    const found = await identities.listUsers({
      search: { field: "email", value: row.email },
      limit: 50,
    });
    backendId = found.data?.users.find(
      (user) => user.email?.toLowerCase() === row.email.toLowerCase()
    )?.id;
  }
  const saved = backendId
    ? await db
        .from("app_users")
        .update({ backend_user_id: backendId })
        .eq("id", row.id)
        .is("backend_user_id", null)
    : { error: created.error ?? { message: "no id returned" } };
  if (saved.error) {
    failed += 1;
    console.error(`failed ${row.id}: ${saved.error.message}`);
  }
}
const { count } = await db
  .from("app_users")
  .select("id", { count: "exact", head: true })
  .is("backend_user_id", null);
console.log(`${count} account(s) still without a sign-in, ${failed} failed`);
process.exit(failed || (count && !dryRun) ? 1 : 0);
