import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express, Request, Response } from "express";
import { PRODUCTION_CLERK_PUBLISHABLE_KEY } from "../../shared/const";

const m = vi.hoisted(() => ({
  env: { clerkSecretKey: "sk_live_offlineFixtureOnly" },
  verify: vi.fn(), client: vi.fn(), user: vi.fn(), upsert: vi.fn(), sign: vi.fn(),
}));
vi.mock("./env", () => ({ ENV: m.env }));
vi.mock("@clerk/backend", () => ({ verifyToken: m.verify, createClerkClient: m.client }));
vi.mock("../db", () => ({ upsertUser: m.upsert }));
vi.mock("./sdk", () => ({ sdk: { createSessionToken: m.sign } }));
import { registerOAuthRoutes } from "./oauth";

let handler: (req: Request, res: Response) => Promise<void>;
const request = () => ({ body: { token: "offline-token" }, protocol: "https", headers: {} }) as Request;
function response() {
  const res = { status: vi.fn(), json: vi.fn(), cookie: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}
beforeEach(() => {
  vi.clearAllMocks();
  m.env.clerkSecretKey = "sk_live_offlineFixtureOnly";
  vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", PRODUCTION_CLERK_PUBLISHABLE_KEY);
  m.verify.mockResolvedValue({ sub: "offline-user", iss: "https://clerk.kidzrstarz.com" });
  m.client.mockReturnValue({ users: { getUser: m.user } });
  m.user.mockResolvedValue({ firstName: "Offline", lastName: "User", emailAddresses: [], externalAccounts: [] });
  m.upsert.mockResolvedValue(undefined);
  m.sign.mockResolvedValue("offline-app-session");
  registerOAuthRoutes({ post: (_path: string, callback: typeof handler) => { handler = callback; }, get: vi.fn() } as unknown as Express);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("production Clerk exchange stays on the existing real instance", () => {
  it("verifies the token and issuer before creating a legacy-compatible app cookie", async () => {
    const res = response();
    await handler(request(), res as unknown as Response);
    expect(m.verify).toHaveBeenCalledWith("offline-token", { secretKey: "sk_live_offlineFixtureOnly" });
    expect(m.user).toHaveBeenCalledWith("offline-user");
    expect(m.upsert.mock.calls[0][0]).not.toHaveProperty("role");
    expect(res.cookie).toHaveBeenCalledWith("app_session_id", "offline-app-session", expect.objectContaining({ httpOnly: true, secure: true, sameSite: "none", path: "/" }));
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
  it("retains the already deployed public fallback if no build/runtime override exists", async () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");
    const res = response();
    await handler(request(), res as unknown as Response);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
  it.each(["https://different-live.example.invalid", "https://test.clerk.accounts.dev", undefined])("rejects a correctly signed token from another issuer %s", async issuer => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    m.verify.mockResolvedValueOnce({ sub: "offline-user", iss: issuer });
    const res = response();
    await handler(request(), res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(m.user).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });
  it("rejects Clerk test public configuration before any provider or DB call", async () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "pk_test_offlineFixture");
    const res = response();
    await handler(request(), res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("rejects Clerk test secret configuration before any provider or DB call", async () => {
    m.env.clerkSecretKey = "sk_test_offlineFixture";
    const res = response();
    await handler(request(), res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });
});
