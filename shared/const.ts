export const COOKIE_NAME = "app_session_id";
export const ONE_YEAR_MS = 1000 * 60 * 60 * 24 * 365;
export const AXIOS_TIMEOUT_MS = 30_000;
export const UNAUTHED_ERR_MSG = 'Please login (10001)';
export const NOT_ADMIN_ERR_MSG = 'You do not have required permission (10002)';

export type ClerkTestPublishableKeyConfig = {
  publishableKey: string | null;
  frontendApi: string | null;
  error: string | null;
};

/** Syntax/mode validation only: real token verification still happens on the server. */
export function getClerkTestPublishableKeyConfig(
  value: unknown
): ClerkTestPublishableKeyConfig {
  const invalid = (error: string): ClerkTestPublishableKeyConfig => ({
    publishableKey: null,
    frontendApi: null,
    error,
  });

  if (typeof value !== "string" || !value.trim()) {
    return invalid("VITE_CLERK_PUBLISHABLE_KEY is not configured.");
  }
  if (!value.startsWith("pk_test_")) {
    return invalid("VITE_CLERK_PUBLISHABLE_KEY must be a Clerk test-mode key (pk_test_).");
  }

  const encodedFrontendApi = value.slice("pk_test_".length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedFrontendApi)) {
    return invalid("VITE_CLERK_PUBLISHABLE_KEY is not a valid Clerk publishable key.");
  }

  try {
    // Clerk publishable keys encode the instance's frontend API hostname plus '$'.
    const decoded = atob(encodedFrontendApi);
    const frontendApi = decoded.slice(0, -1);
    const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    if (!decoded.endsWith("$") || frontendApi.length > 253 || !hostnamePattern.test(frontendApi)) {
      return invalid("VITE_CLERK_PUBLISHABLE_KEY is not a valid Clerk publishable key.");
    }
    return { publishableKey: value, frontendApi, error: null };
  } catch {
    return invalid("VITE_CLERK_PUBLISHABLE_KEY is not a valid Clerk publishable key.");
  }
}

/** Never include credential values in setup errors or logs. */
export function getClerkTestSecretKeyError(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) {
    return "CLERK_SECRET_KEY is not configured.";
  }
  if (!/^sk_test_[A-Za-z0-9]+$/.test(value)) {
    return "CLERK_SECRET_KEY must be a valid Clerk test-mode key (sk_test_).";
  }
  return null;
}

/** Existing production Clerk public setting; not a secret. */
export const PRODUCTION_CLERK_PUBLISHABLE_KEY = "pk_live_Y2xlcmsua2lkenJzdGFyei5jb20k";

export function getClerkLivePublishableKeyConfig(value: unknown): ClerkTestPublishableKeyConfig {
  if (typeof value !== "string" || !value.startsWith("pk_live_")) {
    return { publishableKey: null, frontendApi: null, error: "VITE_CLERK_PUBLISHABLE_KEY must be a production Clerk key (pk_live_)." };
  }
  const parsed = getClerkTestPublishableKeyConfig(`pk_test_${value.slice("pk_live_".length)}`);
  return { ...parsed, publishableKey: parsed.error ? null : value };
}

export function getClerkLiveSecretKeyError(value: unknown): string | null {
  return typeof value === "string" && /^sk_live_[A-Za-z0-9]+$/.test(value)
    ? null : "CLERK_SECRET_KEY must be a valid production Clerk secret (sk_live_).";
}
