import { getClerkLivePublishableKeyConfig, PRODUCTION_CLERK_PUBLISHABLE_KEY } from "@shared/const";

export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Browser-safe public configuration is supplied at Vite build time. Never fall
// accept a test instance. Preserve the already deployed public production fallback.
export const CLERK_AUTH_CONFIG = getClerkLivePublishableKeyConfig(
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || PRODUCTION_CLERK_PUBLISHABLE_KEY
);
export const CLERK_PUBLISHABLE_KEY = CLERK_AUTH_CONFIG.publishableKey;

// Kept for any legacy references — Clerk modal is now used instead.
export const getLoginUrl = () => "#";
