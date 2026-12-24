import { getBackendConfig } from "@/lib/backend/config";

/** Accounts and data are off until the Amplify backend is connected. */
export function isSupabaseConfigured(): boolean {
  return getBackendConfig() !== null;
}
