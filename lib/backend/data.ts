import { createClient } from "@aws-amplifygen3/backend-client-js";
import { PostgrestClient } from "@aws-amplifygen3/postgrest-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { requireBackendConfig } from "./config";
import { schedulePushDrain, touchesTicketStatus } from "./status-push";
import type { DataClient } from "./types";

type ServiceClient = DataClient;
let service: { url: string; client: ServiceClient } | undefined;

const watchedFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.ok && touchesTicketStatus(input, init)) schedulePushDrain();
  return response;
};

/**
 * Bypasses row level security. Requests are signed with the environment's IAM
 * role, so there is no service key to store or leak. Server code only.
 */
export function createServiceClient(): ServiceClient {
  const { url } = requireBackendConfig();
  if (service?.url !== url) {
    const client = createClient(url, {
      awsCredentialsProvider: fromNodeProviderChain(),
      global: { fetch: watchedFetch },
    });
    service = { url, client: client as unknown as ServiceClient };
  }
  return service.client;
}

/** Runs as the signed-in user, or as `anon` without a token; RLS applies. */
export function createUserClient(jwt: string | null): DataClient {
  const { url, publishableKey } = requireBackendConfig();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new PostgrestClient<any, any, "public">(`${url}/rest`, {
    headers: {
      apikey: publishableKey,
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
    },
    fetch: watchedFetch,
  });
}
