import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { createClient as createBackendClient } from "@aws-amplifygen3/backend-client-js";
import { authRequest } from "@/lib/backend/auth-http";
import { createUserClient } from "@/lib/backend/data";
import { storage } from "@/lib/backend/storage";

/** Key argument that asks for the service role (requests are signed, not keyed). */
export const SERVICE_ROLE = "service-role";

/**
 * Backend client with the call shapes the isolation tests use. Users get the
 * token a real sign-in returns, so row level security is really exercised.
 */
export function createClient(url: string, key: string, _options?: unknown) {
  void _options;
  const isService = key === SERVICE_ROLE;
  const service = createBackendClient(url, {
    awsCredentialsProvider: async () => ({
      accessKeyId: "local",
      secretAccessKey: "local",
    }),
  });
  const identities = createServerAdmin({ baseUrl: `${url}/auth` });
  let jwt: string | null = null;
  const data = () =>
    (isService ? service : createUserClient(jwt)) as ReturnType<
      typeof createUserClient
    >;
  return {
    from: (table: string) => data().from(table),
    rpc: (name: string, args?: Record<string, unknown>) =>
      data().rpc(name, args),
    storage: isService ? storage : null,
    auth: {
      async signInWithPassword(input: { email: string; password: string }) {
        const response = await authRequest("POST", "/sign-in/email", {
          body: input,
        });
        const token = await authRequest("GET", "/token", {
          session: response.session,
        });
        jwt = typeof token.body?.token === "string" ? token.body.token : null;
        return { error: jwt ? null : new Error("sign-in failed") };
      },
      async signOut() {
        jwt = null;
        return { error: null };
      },
      admin: {
        async createUser(input: {
          email: string;
          password: string;
          email_confirm?: boolean;
        }) {
          const created = await identities.createUser({
            email: input.email,
            password: input.password,
            name: "Isolation test",
            data: { emailVerified: true },
          });
          if (created.error || !created.data.user)
            return { data: { user: null }, error: created.error };
          const row = await service
            .from("app_users")
            .insert({
              backend_user_id: created.data.user.id,
              email: input.email.toLowerCase(),
              email_confirmed_at: new Date().toISOString(),
            })
            .select("id")
            .single();
          return {
            data: { user: row.data as { id: string } | null },
            error: row.error,
          };
        },
        async deleteUser(id: string) {
          const row = await service
            .from("app_users")
            .delete()
            .eq("id", id)
            .select("backend_user_id")
            .maybeSingle();
          const backendId = row.data?.backend_user_id;
          if (backendId) await identities.deleteUser({ userId: backendId });
          return { error: row.error };
        },
      },
    },
  };
}
