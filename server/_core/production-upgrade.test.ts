import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { getClerkLivePublishableKeyConfig, getClerkLiveSecretKeyError, PRODUCTION_CLERK_PUBLISHABLE_KEY, COOKIE_NAME } from "../../shared/const";
import { THEME_ARTWORK } from "../../shared/themeArtwork";
import { THEME_TEMPLATES } from "../../shared/themeTemplates";
import { getPaymentScope, isStripeContextValid } from "../services/paymentContext";

const source = (name: string) => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("Railway production promotion compatibility", () => {
  it("keeps the production cookie and production public Clerk instance", () => {
    expect(COOKIE_NAME).toBe("app_session_id");
    expect(getClerkLivePublishableKeyConfig(PRODUCTION_CLERK_PUBLISHABLE_KEY)).toEqual({
      publishableKey: PRODUCTION_CLERK_PUBLISHABLE_KEY, frontendApi: "clerk.kidzrstarz.com", error: null,
    });
  });
  it.each([undefined, "", "pk_test_offline", "pk_live_", "pk_live_not-valid!"])("rejects invalid/test public Clerk config %s", value => {
    expect(getClerkLivePublishableKeyConfig(value).publishableKey).toBeNull();
    expect(getClerkLivePublishableKeyConfig(value).error).toBeTruthy();
  });
  it("accepts live secret syntax only, without claiming real account validation", () => {
    expect(getClerkLiveSecretKeyError("sk_live_offlineFixtureOnly")).toBeNull();
    for (const value of [undefined, "", "sk_test_offlineFixture", "pk_live_offline", "sk_live_"]) {
      expect(getClerkLiveSecretKeyError(value)).toBeTruthy();
    }
    const oauth = source("server/_core/oauth.ts");
    expect(oauth).toContain("getClerkLivePublishableKeyConfig");
    expect(oauth).toContain("getClerkLiveSecretKeyError");
    expect(oauth).toContain("payload.iss !== config.issuer");
    expect(oauth).toContain("verifyToken(token, { secretKey: config.secretKey })");
  });
  it("reads existing live environment names and ignores incidental test values", async () => {
    vi.stubEnv("JWT_SECRET", "production-session-fixture-32-characters-long");
    vi.stubEnv("OPENAI_API_KEY", "production-provider-offline-fixture");
    vi.stubEnv("OPENAI_BASE_URL", "https://production-provider.invalid/v1");
    vi.stubEnv("VITE_APP_ID", "existing-production-app");
    vi.stubEnv("MANUS_PROJECT_ID", "unrelated-test-project");
    vi.stubEnv("KIDZRSTARZ_OPENAI_API_KEY", "never-use-this-test-fixture");
    const { ENV } = await import("./env");
    expect(ENV.cookieSecret).toBe("production-session-fixture-32-characters-long");
    expect(ENV.openAiApiKey).toBe("production-provider-offline-fixture");
    expect(ENV.openAiBaseUrl).toBe("https://production-provider.invalid/v1");
    expect(ENV.appId).toBe("existing-production-app");
  });
  it("routes root through the real provider-wrapped Home, never the simulator", () => {
    const app = source("client/src/App.tsx");
    const main = source("client/src/main.tsx");
    expect(app).toContain('<Route path={"/"} component={Home} />');
    expect(app).toContain('<Route path={"/original"} component={Home} />');
    expect(app + main).not.toContain("PrototypeOrder");
    expect(app).not.toContain('path={"/try"}');
    expect(main).toContain("<ClerkProvider");
    expect(main).toContain("<trpc.Provider");
    expect(main).toContain("<App />");
  });
  it("bundles all twelve public illustrations and playable media without changing customer storage", () => {
    const paths = [...Object.values(THEME_ARTWORK), ...THEME_TEMPLATES.map(theme => theme.imagePath!)];
    expect(paths).toHaveLength(12);
    expect(new Set(paths).size).toBe(12);
    for (const path of paths) {
      expect(path).toMatch(/^\/images\/themes\/[a-z-]+\.webp$/);
      expect(existsSync(new URL(`../../client/public${path}`, import.meta.url))).toBe(true);
      const image = readFileSync(new URL(`../../client/public${path}`, import.meta.url));
      expect(image.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(image.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }
    expect(source("client/src/components/StoryDemo.tsx")).toContain('src="/media/demo/star-rescue-v2.mp4"');
    expect(source("shared/narratorPresets.ts")).toContain('"/audio/narrators/bubbles-animated-v4.mp3"');
    const demo = readFileSync(new URL("../../client/public/media/demo/star-rescue-v2.mp4", import.meta.url));
    expect(demo.length).toBeGreaterThan(1_000_000);
    expect(demo.subarray(4, 8).toString("ascii")).toBe("ftyp");
    expect(readFileSync(new URL("../../client/public/audio/narrators/bubbles-animated-v4.mp3", import.meta.url)).length).toBeGreaterThan(1_000);
    expect(source("server/_core/index.ts")).not.toContain("registerStorageProxy");
  });
  it("retains both raw-body Stripe endpoints and removes global test indexing suppression", () => {
    const startup = source("server/_core/index.ts");
    expect(startup).toContain('app.post("/api/stripe/webhook", express.raw(');
    expect(startup).toContain('app.post("/api/webhooks/stripe", express.raw(');
    expect(startup).not.toContain('res.setHeader("X-Robots-Tag", "noindex, nofollow")');
  });
  it("preserves stable Railway payment scope and accepts signed legacy live objects only", () => {
    vi.stubEnv("MANUS_PROJECT_ID", "must-not-affect-production");
    vi.stubEnv("RAILWAY_PROJECT_ID", "production-project");
    vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "production-environment");
    vi.stubEnv("RAILWAY_SERVICE_ID", "production-service");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_offlineFixture");
    expect(getPaymentScope()).toBe("railway:production-project:production-environment:production-service");
    expect(isStripeContextValid(true, { order_id: "12" })).toBe(true);
    expect(isStripeContextValid(false, { order_id: "12" })).toBe(false);
    expect(isStripeContextValid(true, { app_scope: "manus-test:other" })).toBe(false);
  });
  it("requires admin permission for coupon creation and paid access for full downloads", () => {
    const orders = source("server/routers/orders.ts");
    expect(orders).toContain("adminCreatePromoCode: adminProcedure");
    for (const name of ["getVideoDownloadUrl", "getCharacterDownloadUrl"]) {
      const section = orders.split(`${name}: publicProcedure`)[1].split("}),")[0];
      expect(section).toContain('order.paymentStatus !== "paid"');
    }
  });
});
