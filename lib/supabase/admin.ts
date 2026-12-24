import { findAccount, listAccounts, toUser } from "@/lib/backend/accounts";
import { createServiceClient } from "@/lib/backend/data";
import { storage } from "@/lib/backend/storage";
import type { BackendError, User } from "@/lib/backend/types";

const failure = (error: unknown): BackendError => ({
  message: error instanceof Error ? error.message : "Request failed",
});

/**
 * Service-role client for server-only operations that must bypass RLS, such as
 * notifying someone other than the person making the request. It signs with the
 * environment's IAM role, so there is no key.
 *
 * NEVER import this from a Client Component.
 */
export function createAdminClient() {
  const client = createServiceClient();
  return {
    from: client.from.bind(client) as typeof client.from,
    rpc: client.rpc.bind(client) as typeof client.rpc,
    storage,
    auth: {
      admin: {
        async getUserById(id: string): Promise<{
          data: { user: User | null };
          error: BackendError | null;
        }> {
          try {
            const row = await findAccount(id);
            return row
              ? { data: { user: toUser(row) }, error: null }
              : { data: { user: null }, error: { message: "User not found" } };
          } catch (error) {
            return { data: { user: null }, error: failure(error) };
          }
        },
        async listUsers(input: { page: number; perPage: number }): Promise<{
          data: { users: User[] };
          error: BackendError | null;
        }> {
          try {
            const rows = await listAccounts(input.page, input.perPage);
            return { data: { users: rows.map(toUser) }, error: null };
          } catch (error) {
            return { data: { users: [] }, error: failure(error) };
          }
        },
      },
    },
  };
}
