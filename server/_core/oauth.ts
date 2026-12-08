import {
  COOKIE_NAME,
  ONE_YEAR_MS,
  getClerkLivePublishableKeyConfig,
  getClerkLiveSecretKeyError,
  PRODUCTION_CLERK_PUBLISHABLE_KEY,
} from "@shared/const";
import { createClerkClient, verifyToken } from "@clerk/backend";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";
import { ENV } from "./env";

class AuthSetupError extends Error {}

type ClerkProductionConfig = {
  publishableKey: string;
  secretKey: string;
  issuer: string;
};

function getClerkProductionConfig(): ClerkProductionConfig {
  // The server must receive the same browser-safe public setting used by Vite.
  // Secret/publishable keys are opaque: matching instances are established by
  // real signature verification and the issuer check below, not prefix alone.
  const publicConfig = getClerkLivePublishableKeyConfig(
    process.env.VITE_CLERK_PUBLISHABLE_KEY || PRODUCTION_CLERK_PUBLISHABLE_KEY
  );
  const secretError = getClerkLiveSecretKeyError(ENV.clerkSecretKey);
  if (publicConfig.error || secretError || !publicConfig.publishableKey || !publicConfig.frontendApi) {
    throw new AuthSetupError(publicConfig.error || secretError || "Clerk production authentication is not configured.");
  }
  return {
    publishableKey: publicConfig.publishableKey,
    secretKey: ENV.clerkSecretKey,
    issuer: `https://${publicConfig.frontendApi}`,
  };
}

// Lazy-initialise only after production-mode configuration and a real token validate.
let _clerkClient: ReturnType<typeof createClerkClient> | null = null;
function getClerkClient(config: ClerkProductionConfig) {
  if (!_clerkClient) {
    _clerkClient = createClerkClient({
      publishableKey: config.publishableKey,
      secretKey: config.secretKey,
    });
  }
  return _clerkClient;
}

export function registerOAuthRoutes(app: Express) {
  /**
   * POST /api/auth/clerk-session
   * Called after real Clerk sign-in. Verify the production instance's session token,
   * upsert its user, and issue our app-owned JWT cookie. Existing DB roles and
   * guest-order claiming remain unchanged; no development user is substituted.
   */
  app.post("/api/auth/clerk-session", async (req: Request, res: Response) => {
    const token: unknown = req.body?.token;
    if (typeof token !== "string" || !token.trim()) {
      res.status(400).json({ error: "Missing token" });
      return;
    }

    try {
      const config = getClerkProductionConfig();
      const payload = await verifyToken(token, { secretKey: config.secretKey });
      if (payload.iss !== config.issuer || typeof payload.sub !== "string" || !payload.sub) {
        throw new Error("Clerk token does not belong to the configured production instance");
      }
      const clerkUserId = payload.sub;
      const clerk = getClerkClient(config);

      // Fetch the real full profile only after signature and instance validation.
      const clerkUser = await clerk.users.getUser(clerkUserId);
      const email = clerkUser.emailAddresses[0]?.emailAddress ?? null;
      const name = [clerkUser.firstName, clerkUser.lastName]
        .filter(Boolean)
        .join(" ") || clerkUser.username || email || "User";
      const loginMethod = clerkUser.externalAccounts[0]?.provider ?? "clerk";

      // Do not assign a role here: preserve the existing user/admin permission logic.
      await db.upsertUser({
        openId: clerkUserId,
        name,
        email,
        loginMethod,
        lastSignedIn: new Date(),
      });

      const sessionToken = await sdk.createSessionToken(clerkUserId, {
        name,
        expiresInMs: ONE_YEAR_MS,
      });
      res.cookie(COOKIE_NAME, sessionToken, {
        ...getSessionCookieOptions(req),
        maxAge: ONE_YEAR_MS,
      });
      res.json({ success: true });
    } catch (error) {
      if (error instanceof AuthSetupError) {
        res.status(503).json({ error: `Authentication setup needed. ${error.message}` });
        return;
      }
      // Provider errors can contain request details. Never log tokens or keys.
      console.warn("[Clerk] Session exchange rejected");
      res.status(401).json({ error: "Invalid or expired Clerk token" });
    }
  });

  // Keep the old GET callback route so existing links don't 404.
  app.get("/api/oauth/callback", (_req: Request, res: Response) => {
    res.redirect(302, "/");
  });
}
