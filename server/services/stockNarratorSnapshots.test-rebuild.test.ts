import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NarratorPresetId } from "../../shared/narratorPresets";
import type { OrderExperienceSnapshot, ThemeDefinition } from "../../shared/experienceCatalog";

const m = vi.hoisted(() => ({ objects: new Map<string, Buffer>(), send: vi.fn(), post: vi.fn() }));
vi.mock("@aws-sdk/client-s3", () => ({
  GetObjectCommand: class { readonly kind = "get"; constructor(readonly input: { Key: string }) {} },
  PutObjectCommand: class { readonly kind = "put"; constructor(readonly input: { Key: string }) {} },
  S3Client: class { send = m.send; destroy() {} },
}));
vi.mock("axios", () => ({ default: { post: m.post } }));

import {
  EXPERIENCE_CATALOG_KEY,
  ExperienceCatalogIntegrityError,
  getOrderExperience,
  orderExperienceSnapshotSchema,
  resolveNewOrderExperience,
} from "./experienceCatalog";
import { getLegacyStockNarratorRecipe, getStockNarratorDefinition } from "./stockNarrators";

const theme: ThemeDefinition = {
  id: "adventure", title: "Adventure", description: "A fictional adventure.",
  category: "adventures", icon: "sparkles", color: "amber",
  storySetting: "A fictional forest", storyTone: "Warm and playful",
  defaultMusicId: null, featured: true, sortOrder: 0, published: true,
};
let orderNumber = 0;
function fixture(id?: NarratorPresetId): OrderExperienceSnapshot {
  const definition = id ? getStockNarratorDefinition(id) : undefined;
  return {
    version: 1, theme: structuredClone(theme), music: null,
    ...(definition ? {
      narrator: { kind: "stock" as const, id: definition.id, name: definition.name, label: definition.label, recipe: definition.recipe },
    } : {}),
    createdAtIso: "2026-11-07T02:35:00.000Z",
  };
}
function storeReadOnlySnapshot(snapshot: unknown) {
  const originalImageKey = `offline-snapshot-${++orderNumber}/originals/photo.jpg`;
  m.objects.set(`${originalImageKey}.experience.json`, Buffer.from(JSON.stringify(snapshot)));
  return { originalImageKey, storyTheme: "adventure" };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.objects.clear();
  vi.stubEnv("AWS_ACCESS_KEY_ID", "offline-placeholder");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "offline-placeholder");
  vi.stubEnv("S3_REGION", "us-east-1");
  vi.stubEnv("S3_BUCKET", "offline.invalid");
  m.objects.set(EXPERIENCE_CATALOG_KEY, Buffer.from(JSON.stringify({ version: 1, themes: [theme] })));
  m.send.mockImplementation(async (command: { kind: string; input: { Key: string } }) => {
    if (command.kind !== "get") throw new Error("Writes are forbidden in this read-only mocked test");
    const bytes = m.objects.get(command.input.Key);
    if (!bytes) throw Object.assign(new Error("Missing mock snapshot"), { name: "NoSuchKey" });
    return {
      Body: { transformToByteArray: async () => new Uint8Array(bytes) },
      ContentLength: bytes.length, ETag: '"offline-revision"',
    };
  });
  m.post.mockImplementation(() => { throw new Error("Provider invocation is forbidden in snapshot tests"); });
});
afterEach(() => {
  expect(m.send.mock.calls.every(([command]) => command.kind === "get")).toBe(true);
  expect(m.post).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});

describe("stock narrator snapshot version compatibility without writes or provider calls", () => {
  it.each(["playful", "robot", "bedtime"] as const)("resolves a fresh %s selection with Bubbles on v2 and the cheerful slots on v3", async id => {
    const selected = await resolveNewOrderExperience("adventure", "none", id);
    expect(selected.narrator?.kind).toBe("stock");
    if (selected.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    expect(selected.narrator.recipe).toEqual(getStockNarratorDefinition(id).recipe);
    expect(selected.narrator.recipe.version).toBe(id === "playful" ? 2 : 3);
    expect(orderExperienceSnapshotSchema.parse(selected)).toEqual(selected);
    selected.narrator.recipe.voiceSettings.stability = 0.01;
    const another = await resolveNewOrderExperience("adventure", "none", id);
    expect(another.narrator?.kind === "stock" && another.narrator.recipe).toEqual(getStockNarratorDefinition(id).recipe);
  });
  it("reads saved Beep and Luna snapshots with their original v1 recipes exactly as saved", async () => {
    for (const [id, name, label] of [["robot", "Beep", "Friendly Robot"], ["bedtime", "Luna", "Cozy Narrator"]] as const) {
      const snapshot = fixture(id);
      if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
      snapshot.narrator.name = name;
      snapshot.narrator.label = label;
      snapshot.narrator.recipe = getLegacyStockNarratorRecipe(id);
      const order = storeReadOnlySnapshot(snapshot);
      expect(await getOrderExperience(order)).toEqual(snapshot);
    }
  });
  it("reads saved v1 Bubbles exactly without consulting today's v2 defaults", async () => {
    const snapshot = fixture("playful");
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    snapshot.narrator.recipe = getLegacyStockNarratorRecipe("playful");
    snapshot.narrator.recipe.voiceSettings.speed = 0.88;
    snapshot.narrator.recipe.voiceSettings.style = 0.31;
    const order = storeReadOnlySnapshot(snapshot);
    const first = await getOrderExperience(order);
    expect(first).toEqual(snapshot);
    expect(first?.narrator?.kind === "stock" && first.narrator.recipe.version).toBe(1);
    if (first?.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    first.narrator.recipe.voiceSettings.stability = 0.01;
    first.narrator.recipe.effect.version = "none-v1";
    first.narrator.name = "Caller mutation";
    expect(await getOrderExperience(order)).toEqual(snapshot);
  });
  it("reads saved v2 Bubbles with saved supported controls and defensive nested cache copies", async () => {
    const snapshot = fixture("playful");
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    snapshot.narrator.recipe.voiceSettings.stability = 0.52;
    const order = storeReadOnlySnapshot(snapshot);
    const first = await getOrderExperience(order);
    expect(first).toEqual(snapshot);
    if (first?.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    first.narrator.recipe.voiceSettings.similarity_boost = 0.01;
    first.narrator.label = "Caller mutation";
    expect(await getOrderExperience(order)).toEqual(snapshot);
  });
  it.each(["robot", "bedtime"] as const)("reads a saved v3 %s recipe with its own cue exactly as saved", async id => {
    const snapshot = fixture(id);
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    snapshot.narrator.recipe.voiceSettings.stability = 0.38;
    const order = storeReadOnlySnapshot(snapshot);
    const first = await getOrderExperience(order);
    expect(first).toEqual(snapshot);
    expect(first?.narrator?.kind === "stock" && first.narrator.recipe.version).toBe(3);
    if (first?.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    first.narrator.recipe.voiceSettings.similarity_boost = 0.01;
    first.narrator.label = "Caller mutation";
    expect(await getOrderExperience(order)).toEqual(snapshot);
  });
  it("preserves omitted narrator legacy snapshots and retires new personal selections without adopting Bubbles", async () => {
    const legacy = fixture();
    expect(orderExperienceSnapshotSchema.parse(legacy)).not.toHaveProperty("narrator");
    expect(await getOrderExperience(storeReadOnlySnapshot(legacy))).not.toHaveProperty("narrator");
    expect(await resolveNewOrderExperience("adventure")).not.toHaveProperty("narrator");
    await expect(resolveNewOrderExperience("adventure", "none", "personal")).rejects.toThrow(
      "Your own voice is no longer available. Please choose one of our storytellers."
    );
    // Orders saved before the option was retired keep their personal snapshot.
    const personal = {
      ...fixture("playful"),
      narrator: { kind: "personal" as const, id: "personal" as const, label: "Your Personal Recording" },
    };
    expect(orderExperienceSnapshotSchema.parse(personal).narrator).not.toHaveProperty("recipe");
  });
  it("rejects malformed present v2 controls as corruption, not as a legacy missing-narrator fallback", async () => {
    const snapshot = fixture("playful");
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    const malformed = {
      ...snapshot,
      narrator: { ...snapshot.narrator, recipe: {
        ...snapshot.narrator.recipe,
        voiceSettings: { ...snapshot.narrator.recipe.voiceSettings, speed: 1.02 },
      } },
    };
    expect(orderExperienceSnapshotSchema.safeParse(malformed).success).toBe(false);
    await expect(getOrderExperience(storeReadOnlySnapshot(malformed))).rejects.toBeInstanceOf(ExperienceCatalogIntegrityError);
  });
  it("rejects personal/stock mixing and unknown stock selection IDs", () => {
    const snapshot = fixture("playful");
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock selection");
    expect(orderExperienceSnapshotSchema.safeParse({
      ...snapshot, narrator: { kind: "personal", id: "personal", label: "Personal", recipe: snapshot.narrator.recipe },
    }).success).toBe(false);
    expect(orderExperienceSnapshotSchema.safeParse({
      ...snapshot, narrator: { ...snapshot.narrator, id: "unknown" },
    }).success).toBe(false);
  });
});
