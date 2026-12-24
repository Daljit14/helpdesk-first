import type { PostgrestClient } from "@aws-amplifygen3/postgrest-js";

/** An account as the app sees it. `id` is the original UUID, not Amplify's. */
export type User = {
  id: string;
  email?: string;
  created_at: string;
  updated_at?: string;
  last_sign_in_at?: string;
  email_confirmed_at?: string;
  banned_until?: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown> & {
    provider?: string;
    providers?: string[];
  };
};

export type BackendError = { message: string; code?: string; status?: number };

// The schema is not typed, as before the migration.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DataClient = Pick<PostgrestClient<any, any, "public">, "from"> & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc: PostgrestClient<any, any, "public">["rpc"];
};
