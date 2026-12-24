export type BackendConfig = { url: string; publishableKey: string };

/** Amplify sets both variables on every deployment of an app with a backend. */
export function getBackendConfig(): BackendConfig | null {
  const url = process.env.AMPLIFY_BACKEND_URL?.trim().replace(/\/$/, "");
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY?.trim();
  return url && publishableKey ? { url, publishableKey } : null;
}

export function requireBackendConfig(): BackendConfig {
  const config = getBackendConfig();
  if (!config) {
    throw new Error(
      "AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY are required."
    );
  }
  return config;
}
