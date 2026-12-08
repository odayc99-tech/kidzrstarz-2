import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({
  appId: "isolated-test-app",
  cookieSecret: "offline-only-signing-fixture-key-not-real-credentials",
  oAuthServerUrl: "",
}));
vi.mock("./env", () => ({ ENV: config }));
vi.mock("../db", () => ({ getUserByOpenId: vi.fn(), upsertUser: vi.fn() }));

import { sdk } from "./sdk";

describe("test-application session isolation", () => {
  it("accepts a properly signed session for this application", async () => {
    const token = await sdk.createSessionToken("offline-user", { name: "Offline User" });
    expect(await sdk.verifySession(token)).toEqual({ openId: "offline-user", appId: "isolated-test-app", name: "Offline User" });
  });

  it("rejects an otherwise signed session belonging to another application", async () => {
    const token = await sdk.signSession({ openId: "offline-user", appId: "another-app", name: "Offline User" });
    expect(await sdk.verifySession(token)).toBeNull();
  });

  it("rejects expired sessions", async () => {
    const token = await sdk.createSessionToken("offline-user", { name: "Offline User", expiresInMs: -5000 });
    expect(await sdk.verifySession(token)).toBeNull();
  });

  it("does not sign a session with missing or weak application configuration", async () => {
    const original = config.cookieSecret;
    config.cookieSecret = "short";
    try {
      await expect(sdk.createSessionToken("offline-user", { name: "Offline User" })).rejects.toThrow("at least 32 characters");
    } finally {
      config.cookieSecret = original;
    }
  });
});
