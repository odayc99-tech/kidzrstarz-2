import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getOrderById: vi.fn(),
  getDb: vi.fn(),
  splitStoryIntoScenes: vi.fn(),
  generateImage: vi.fn(),
  generateNarration: vi.fn(),
  cloneVoiceWithElevenLabs: vi.fn(),
  storageReadBytes: vi.fn(),
  storagePut: vi.fn(),
  applyBrandWatermark: vi.fn(),
  getStorageNamespace: vi.fn(),
  notifyOwner: vi.fn(),
  composeStorybookVideo: vi.fn(),
  invokeLLM: vi.fn(),
  getOrderExperience: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
  or: vi.fn(),
  isNull: vi.fn(),
  lt: vi.fn(),
  sql: vi.fn(),
  orders: {
    id: "orders.id",
    status: "orders.status",
    paymentStatus: "orders.paymentStatus",
    storyApproved: "orders.storyApproved",
    generatedImageKey: "orders.generatedImageKey",
    videoKey: "orders.videoKey",
    videoUrl: "orders.videoUrl",
    errorMessage: "orders.errorMessage",
    updatedAt: "orders.updatedAt",
  },
  storyScenes: {
    id: "storyScenes.id",
    orderId: "storyScenes.orderId",
  },
}));

vi.mock("../db", () => ({
  getOrderById: mocks.getOrderById,
  getDb: mocks.getDb,
}));
vi.mock("../../drizzle/schema", () => ({
  orders: mocks.orders,
  storyScenes: mocks.storyScenes,
}));
vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: mocks.and,
  or: mocks.or,
  isNull: mocks.isNull,
  lt: mocks.lt,
  sql: mocks.sql,
}));
vi.mock("../services/sceneSplitter", () => ({ splitStoryIntoScenes: mocks.splitStoryIntoScenes }));
vi.mock("../_core/imageGeneration", () => ({ generateImage: mocks.generateImage }));
vi.mock("../services/ttsService", () => ({
  generateNarration: mocks.generateNarration,
  cloneVoiceWithElevenLabs: mocks.cloneVoiceWithElevenLabs,
}));
vi.mock("../storage", () => ({
  storageReadBytes: mocks.storageReadBytes,
  storagePut: mocks.storagePut,
}));
vi.mock("../services/watermark", () => ({ applyBrandWatermark: mocks.applyBrandWatermark }));
vi.mock("../services/storageNamespace", () => ({ getStorageNamespace: mocks.getStorageNamespace }));
vi.mock("../_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("../services/videoComposition", () => ({ composeStorybookVideo: mocks.composeStorybookVideo }));
vi.mock("../_core/llm", () => ({ invokeLLM: mocks.invokeLLM }));
vi.mock("nanoid", () => ({ nanoid: vi.fn(() => "test-id") }));
vi.mock("../services/musicAssets", () => ({ getOrderExperience: mocks.getOrderExperience }));

import { isVideoGenerating, processVideoGeneration, scheduleVideoGeneration } from "./videoGenerationJob";
import { getStockNarratorDefinition } from "../services/stockNarrators";
import { clearVoiceCloneFailure, recordVoiceCloneFailure } from "../services/voiceCloneFailure";

type TestScene = {
  id: number;
  orderId: number;
  sceneIndex: number;
  sceneText: string;
  illustrationPrompt: string | null;
  illustrationKey: string | null;
  illustrationUrl: string | null;
  narrationKey: string | null;
  narrationUrl: string | null;
  status: string;
};

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 22,
    userId: 7,
    status: "completed",
    paymentStatus: "paid",
    storyApproved: true,
    story: "A kind adventure.",
    storyTheme: "adventure",
    childName: "Ari",
    childDescription: "curly hair",
    generatedImageKey: "orders/22/paid-character.png",
    generatedImageUrl: "https://unsigned.invalid/paid-character.png",
    originalImageKey: "orders/22/original.png",
    originalImageUrl: "https://unsigned.invalid/original.png",
    voiceSampleKey: null,
    voiceSampleUrl: null,
    elevenlabsVoiceId: null,
    videoKey: null,
    videoUrl: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

function findEqValue(condition: unknown, field: unknown): unknown {
  if (!condition || typeof condition !== "object") return undefined;
  const record = condition as { eq?: unknown[]; and?: unknown[] };
  if (record.eq && record.eq[0] === field) return record.eq[1];
  for (const nested of record.and || []) {
    const found = findEqValue(nested, field);
    if (found !== undefined) return found;
  }
  return undefined;
}

function createDatabase(initialScenes: TestScene[] = [], claimAffectedRows = 1) {
  const scenes = initialScenes.map((scene) => ({ ...scene }));
  const orderSets: Record<string, unknown>[] = [];
  const orderWrites: Array<{ values: Record<string, unknown>; condition: unknown; affectedRows: number }> = [];
  const state = order({ errorMessage: null, updatedAt: new Date(Math.floor(Date.now() / 1000) * 1000) }) as Record<string, any>;
  const sceneSets: Record<string, unknown>[] = [];
  let nextId = Math.max(0, ...scenes.map((scene) => scene.id)) + 1;

  function value(input: any): any {
    if (input?.text?.startsWith("DATE_SUB")) return new Date(Math.floor(Date.now() / 1000) * 1000 - 30 * 60 * 1000);
    return input;
  }
  function matches(condition: any): boolean {
    if (condition.and) return condition.and.every(matches);
    if (condition.or) return condition.or.some(matches);
    const field = (name: string) => state[name.replace("orders.", "")];
    if (condition.eq) {
      const left = field(condition.eq[0]);
      const right = value(condition.eq[1]);
      return left instanceof Date && right instanceof Date ? +left === +right : left === right;
    }
    if (condition.lt) return field(condition.lt[0]) < value(condition.lt[1]);
    if (condition.isNull) return field(condition.isNull) == null;
    throw new Error(`Unmodelled condition ${JSON.stringify(condition)}`);
  }
  function apply(values: Record<string, any>) {
    const previous = state.updatedAt;
    for (const [key, next] of Object.entries(values)) {
      if (next?.text?.startsWith("GREATEST")) {
        state[key] = new Date(Math.max(Math.floor(Date.now() / 1000) * 1000, +previous + 1000));
      } else if (next?.text?.startsWith("CASE")) {
        if (!state.errorMessage || state.errorMessage.startsWith("Video: ")) state[key] = values.status === "failed" ? next.values[2] : null;
      } else state[key] = next;
    }
  }
  const db = {
    transaction: vi.fn(),
    select: vi.fn(() => ({
      from: (table: unknown) => ({
        where: (condition: unknown) => {
          if (table === mocks.orders) {
            const rows = matches(condition) ? [{ ...state }] : [];
            const limited = Object.assign(Promise.resolve(rows), { for: async () => rows });
            return { limit: () => limited };
          }
          const sceneId = findEqValue(condition, mocks.storyScenes.id);
          return Promise.resolve(sceneId === undefined
            ? scenes
            : scenes.filter((scene) => scene.id === sceneId));
        },
      }),
    })),
    insert: vi.fn(() => ({
      values: async (values: Record<string, unknown>) => {
        scenes.push({
          id: nextId++,
          orderId: values.orderId as number,
          sceneIndex: values.sceneIndex as number,
          sceneText: values.sceneText as string,
          illustrationPrompt: (values.illustrationPrompt as string | null) || null,
          illustrationKey: null,
          illustrationUrl: null,
          narrationKey: null,
          narrationUrl: null,
          status: values.status as string,
        });
      },
    })),
    update: vi.fn((table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async (condition: unknown) => {
          if (table === mocks.orders) {
            orderSets.push(values);
            const affectedRows = matches(condition) ? (values.status === "processing" ? claimAffectedRows : 1) : 0;
            orderWrites.push({ values, condition, affectedRows });
            if (affectedRows) apply(values);
            return [{ affectedRows }, []];
          }
          sceneSets.push(values);
          const sceneId = findEqValue(condition, mocks.storyScenes.id);
          const scene = scenes.find((candidate) => candidate.id === sceneId);
          if (scene) Object.assign(scene, values);
          return { affectedRows: 1 };
        },
      }),
    })),
  };
  // Model transaction serialization so two independent worker modules can share
  // the same rows without sharing their in-memory active-job guard.
  let pending = Promise.resolve();
  db.transaction.mockImplementation((callback) => {
    const result = pending.then(() => callback(db));
    pending = result.then(() => undefined, () => undefined);
    return result;
  });

  return { db, scenes, orderSets, sceneSets, state, orderWrites };
}

describe("videoGenerationJob paid private-S3 repair", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOrderExperience.mockResolvedValue(null);
    mocks.eq.mockImplementation((field: unknown, value: unknown) => ({ eq: [field, value] }));
    mocks.and.mockImplementation((...conditions: unknown[]) => ({ and: conditions }));
    mocks.or.mockImplementation((...conditions: unknown[]) => ({ or: conditions }));
    mocks.isNull.mockImplementation((field: unknown) => ({ isNull: field }));
    mocks.lt.mockImplementation((field: unknown, value: unknown) => ({ lt: [field, value] }));
    mocks.sql.mockImplementation((strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }));
    mocks.getOrderById.mockResolvedValue(order());
    mocks.splitStoryIntoScenes.mockResolvedValue([
      { sceneIndex: 0, sceneText: "Ari waves.", illustrationPrompt: "Ari waves in a meadow." },
    ]);
    mocks.storageReadBytes.mockImplementation(async (key: string) => {
      if (key === "orders/22/paid-character.png") {
        return { key, data: Buffer.from("private-character"), contentType: "image/jpeg" };
      }
      if (key === "generated/provider-scene.png") {
        return { key, data: Buffer.from("private-provider-result"), contentType: "image/png" };
      }
      throw new Error(`Unexpected key ${key}`);
    });
    mocks.generateImage.mockResolvedValue({
      key: "generated/provider-scene.png",
      url: "https://unsigned.invalid/provider-scene.png",
    });
    mocks.applyBrandWatermark.mockRejectedValue(new Error("watermark unavailable"));
    mocks.generateNarration.mockResolvedValue({
      audioKey: "orders/22/narration/scene.mp3",
      audioUrl: "https://metadata.invalid/scene.mp3",
    });
    mocks.composeStorybookVideo.mockResolvedValue(Buffer.from("video"));
    mocks.storagePut.mockResolvedValue({
      key: "orders/22/videos/final.mp4",
      url: "https://metadata.invalid/final.mp4",
    });
    mocks.getStorageNamespace.mockReturnValue("orders/22");
    mocks.invokeLLM.mockResolvedValue({
      choices: [{ message: { content: "A small child with curly hair, bright eyes, and a yellow jacket." } }],
    });
    mocks.cloneVoiceWithElevenLabs.mockResolvedValue(null);
    mocks.notifyOwner.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses the paid character key for the LLM and edit, then persists the validated provider key when watermarking fails", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await processVideoGeneration(22);

    expect(mocks.storageReadBytes).toHaveBeenCalledWith("orders/22/paid-character.png");
    expect(mocks.storageReadBytes).toHaveBeenCalledWith("generated/provider-scene.png");
    const llmInput = mocks.invokeLLM.mock.calls[0][0].messages[1].content[1].image_url.url;
    expect(llmInput).toBe(`data:image/jpeg;base64,${Buffer.from("private-character").toString("base64")}`);
    expect(mocks.generateImage).toHaveBeenCalledWith(expect.objectContaining({
      originalImages: [{ storageKey: "orders/22/paid-character.png", mimeType: "image/png" }],
    }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(database.sceneSets).toContainEqual({
      illustrationKey: "generated/provider-scene.png",
      illustrationUrl: "https://unsigned.invalid/provider-scene.png",
    });
    expect(mocks.storagePut).toHaveBeenCalledTimes(1);
    expect(mocks.composeStorybookVideo).toHaveBeenCalledWith([
      expect.objectContaining({
        illustrationKey: "generated/provider-scene.png",
        narrationKey: "orders/22/narration/scene.mp3",
      }),
    ], "adventure");
    expect(database.orderSets).toContainEqual(expect.objectContaining({
      videoKey: "orders/22/videos/final.mp4",
      videoUrl: "https://metadata.invalid/final.mp4",
      status: "completed",
    }));
    vi.unstubAllGlobals();
  });

  it.each([
    ["unpaid", false, { paymentStatus: "unpaid" }],
    ["unapproved", false, { storyApproved: false }],
  ])("does no generation work for a %s order", async (_name, _unused, overrides) => {
    mocks.getOrderById.mockResolvedValue(order(overrides));

    await processVideoGeneration(22);

    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.storageReadBytes).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
  });

  it("honors a fresh cross-instance processing claim and does not call providers when affectedRows is zero", async () => {
    const database = createDatabase([], 0);
    mocks.getDb.mockResolvedValue(database.db);

    await processVideoGeneration(22);

    expect(database.orderSets).toContainEqual(expect.objectContaining({ status: "processing", updatedAt: expect.any(Object) }));
    expect(mocks.storageReadBytes).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });

  it("does not fall back to the unsigned character URL when its canonical key cannot be read", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.storageReadBytes.mockRejectedValue(new Error("AccessDenied"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(processVideoGeneration(22)).rejects.toThrow("AccessDenied");

    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(database.orderSets).toContainEqual(expect.objectContaining({ status: "failed" }));
    vi.unstubAllGlobals();
  });

  it("marks a scene failed on upload failure without writing the requested scene destination key", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.applyBrandWatermark.mockResolvedValue(Buffer.from("branded"));
    mocks.storagePut.mockRejectedValue(new Error("S3 upload failed"));

    await expect(processVideoGeneration(22)).rejects.toThrow("incomplete or missing illustrations");

    expect(database.scenes).toHaveLength(1);
    expect(database.scenes[0]).toMatchObject({
      status: "failed",
      illustrationKey: null,
      illustrationUrl: null,
    });
    expect(database.sceneSets).not.toContainEqual(expect.objectContaining({
      illustrationKey: expect.any(String),
    }));
  });

  it("does not compose a partial existing scene set without an explicit retry and releases the claim", async () => {
    const database = createDatabase([
      {
        id: 1,
        orderId: 22,
        sceneIndex: 0,
        sceneText: "Ready",
        illustrationPrompt: "Ready",
        illustrationKey: "orders/22/scenes/ready.png",
        illustrationUrl: "https://metadata.invalid/ready.png",
        narrationKey: null,
        narrationUrl: null,
        status: "completed",
      },
      {
        id: 2,
        orderId: 22,
        sceneIndex: 1,
        sceneText: "Missing",
        illustrationPrompt: "Missing",
        illustrationKey: null,
        illustrationUrl: null,
        narrationKey: null,
        narrationUrl: null,
        status: "failed",
      },
    ]);
    mocks.getDb.mockResolvedValue(database.db);

    await processVideoGeneration(22);

    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(database.orderSets).toContainEqual(expect.objectContaining({ status: "failed" }));
  });

  it("retries missing audio without regenerating an existing illustration", async () => {
    const database = createDatabase([{
      id: 1, orderId: 22, sceneIndex: 0, sceneText: "Ready image", illustrationPrompt: "Ready image",
      illustrationKey: "orders/22/scenes/ready.png", illustrationUrl: "https://metadata.invalid/ready.png",
      narrationKey: null, narrationUrl: null, status: "generating_audio",
    }]);
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22, { retryMissingScenes: true });
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).toHaveBeenCalledOnce();
    expect(mocks.composeStorybookVideo).toHaveBeenCalledOnce();
  });

  it("reuses both stored assets when recovering a scene status after restart", async () => {
    const database = createDatabase([{
      id: 1, orderId: 22, sceneIndex: 0, sceneText: "Ready assets", illustrationPrompt: "Ready assets",
      illustrationKey: "orders/22/scenes/ready.png", illustrationUrl: "https://metadata.invalid/ready.png",
      narrationKey: "orders/22/narration/ready.mp3", narrationUrl: "https://metadata.invalid/ready.mp3", status: "generating_audio",
    }]);
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22, { retryMissingScenes: true });
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).toHaveBeenCalledOnce();
  });

  it("does not upload or complete an empty MP4 from existing completed assets", async () => {
    const database = createDatabase([{
      id: 1, orderId: 22, sceneIndex: 0, sceneText: "Ready assets", illustrationPrompt: "Ready assets",
      illustrationKey: "orders/22/scenes/ready.png", illustrationUrl: "https://metadata.invalid/ready.png",
      narrationKey: "orders/22/narration/ready.mp3", narrationUrl: "https://metadata.invalid/ready.mp3", status: "completed",
    }]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.composeStorybookVideo.mockResolvedValue(Buffer.alloc(0));
    await expect(processVideoGeneration(22)).rejects.toThrow("empty MP4");
    expect(mocks.storagePut).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(database.orderSets).not.toContainEqual(expect.objectContaining({ status: "completed" }));
    expect(database.orderSets).toContainEqual(expect.objectContaining({ status: "failed" }));
  });

  it("does not generate new scenes with a stock narrator when selected voice cloning fails", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ voiceSampleKey: "orders/22/voice.webm" }));
    mocks.cloneVoiceWithElevenLabs.mockResolvedValue(null);
    await expect(processVideoGeneration(22)).rejects.toThrow("Recorded voice cloning failed");
    expect(database.state.errorMessage).toContain("couldn't prepare your recorded voice");
    expect(database.state.errorMessage).toContain("Generate Storybook");
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });

  it("shows the ElevenLabs rejection reason on the failed order so the cause is visible", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ voiceSampleKey: "orders/22/voice.webm" }));
    mocks.cloneVoiceWithElevenLabs.mockResolvedValue(null);
    recordVoiceCloneFailure(
      "ElevenLabs HTTP 422: voice_limit_exceeded - Maximum number of custom voices reached."
    );
    try {
      await expect(processVideoGeneration(22)).rejects.toThrow("Recorded voice cloning failed");
      expect(database.state.errorMessage).toContain("couldn't prepare your recorded voice");
      expect(database.state.errorMessage).toContain(
        "ElevenLabs HTTP 422: voice_limit_exceeded - Maximum number of custom voices reached."
      );
      expect(database.state.errorMessage).toContain("Generate Storybook");
    } finally {
      clearVoiceCloneFailure();
    }
  });

  it("preserves an existing illustration and fails instead of silently completing a custom-voice audio failure", async () => {
    const database = createDatabase([{
      id: 1, orderId: 22, sceneIndex: 0, sceneText: "Ready image", illustrationPrompt: "Ready image",
      illustrationKey: "orders/22/scenes/ready.png", illustrationUrl: "https://metadata.invalid/ready.png",
      narrationKey: null, narrationUrl: null, status: "generating_audio",
    }]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ elevenlabsVoiceId: "OWN_VOICE_ONLY", voiceSampleKey: "orders/22/voice.webm" }));
    mocks.generateNarration.mockRejectedValue(new Error("Custom narrator unavailable"));
    await expect(processVideoGeneration(22, { retryMissingScenes: true })).rejects.toThrow("incomplete or missing illustrations");
    expect(mocks.generateNarration).toHaveBeenCalledWith("Ready image", 7, 22, { elevenlabsVoiceId: "OWN_VOICE_ONLY", requireCustomVoice: true });
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    expect(database.scenes[0].illustrationKey).toBe("orders/22/scenes/ready.png");
    expect(database.scenes[0].status).toBe("failed");
  });

  function stockSnapshot(id: "playful" | "robot" | "bedtime" = "robot") {
    const definition = getStockNarratorDefinition(id);
    return { version: 1, theme: { id: "adventure" }, music: null, narrator: { kind: "stock", id, name: definition.name, label: definition.label, recipe: definition.recipe } };
  }
  function completedScene(id = 1): TestScene {
    return { id, orderId: 22, sceneIndex: id - 1, sceneText: "Previously completed scene", illustrationPrompt: "Keep",
      illustrationKey: `orders/22/scenes/keep-${id}.png`, illustrationUrl: "https://metadata.invalid/keep.png",
      narrationKey: `orders/22/narration/keep-${id}.mp3`, narrationUrl: "https://metadata.invalid/keep.mp3", status: "completed" };
  }

  it.each(["playful", "robot", "bedtime"] as const)("routes a new %s order's actual scene narration through its saved recipe", async id => {
    const snapshot = stockSnapshot(id);
    mocks.getOrderExperience.mockResolvedValue(snapshot);
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22);
    expect(mocks.generateNarration).toHaveBeenCalledWith("Ari waves.", 7, 22, { stockRecipe: snapshot.narrator.recipe });
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).toHaveBeenCalledWith(expect.any(Array), "adventure", null);
  });
  it("uses frozen historical settings on retry and never regenerates completed scene assets", async () => {
    const snapshot = stockSnapshot();
    snapshot.narrator.recipe.voiceSettings.speed = 0.91;
    snapshot.narrator.recipe.voiceId = "AAAAAAAAAAAAAAAAAAAA";
    mocks.getOrderExperience.mockResolvedValue(snapshot);
    const ready = completedScene();
    const missing = { ...completedScene(2), sceneText: "Only this scene", narrationKey: null, narrationUrl: null, status: "failed" };
    const database = createDatabase([ready, missing]);
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22, { retryMissingScenes: true });
    expect(mocks.generateNarration).toHaveBeenCalledOnce();
    expect(mocks.generateNarration).toHaveBeenCalledWith("Only this scene", 7, 22, { stockRecipe: snapshot.narrator.recipe });
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.splitStoryIntoScenes).not.toHaveBeenCalled();
    expect(database.scenes[0]).toEqual(ready);
  });
  it("does not turn an explicitly selected stock audio failure into a silent completed scene", async () => {
    const ready = completedScene();
    const database = createDatabase([ready, { ...completedScene(2), narrationKey: null, narrationUrl: null, status: "failed" }]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    mocks.generateNarration.mockRejectedValue(new Error("Selected stock narrator failed"));
    await expect(processVideoGeneration(22, { retryMissingScenes: true })).rejects.toThrow("incomplete");
    expect(mocks.generateNarration).toHaveBeenCalledOnce();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    expect(database.scenes[0]).toEqual(ready);
    expect(database.scenes[1].illustrationKey).toBe("orders/22/scenes/keep-2.png");
    expect(database.scenes[1].status).toBe("failed");
  });
  it("rejects incomplete stock narration metadata instead of recording success", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    mocks.generateNarration.mockResolvedValue({ audioKey: "", audioUrl: "" });
    await expect(processVideoGeneration(22)).rejects.toThrow("incomplete");
    expect(database.scenes[0].status).toBe("failed");
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });
  it("requires a real saved recording for an explicit personal selection, even with an unrelated cached voice ID", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ elevenlabsVoiceId: "cached-but-no-recording" }));
    mocks.getOrderExperience.mockResolvedValue({ ...stockSnapshot(), narrator: { kind: "personal", id: "personal", label: "Your Personal Recording" } });
    await expect(processVideoGeneration(22)).rejects.toThrow("requires a saved voice recording");
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
    expect(mocks.invokeLLM).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
  });
  it("gives the customer's saved personal recording strict priority over stock snapshot selection", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    mocks.getOrderById.mockResolvedValue(order({ voiceSampleKey: "orders/22/voice.webm", elevenlabsVoiceId: "saved-custom-voice" }));
    await processVideoGeneration(22);
    expect(mocks.generateNarration).toHaveBeenCalledWith("Ari waves.", 7, 22, { elevenlabsVoiceId: "saved-custom-voice", requireCustomVoice: true });
  });
  it("never substitutes a selected stock recipe when the overriding recording cannot be cloned", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    mocks.getOrderById.mockResolvedValue(order({ voiceSampleKey: "orders/22/voice.webm" }));
    await expect(processVideoGeneration(22)).rejects.toThrow("Recorded voice cloning failed");
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
  });
  it("composes existing complete assets without generating narration or changing their recipe/keys", async () => {
    const ready = completedScene();
    const database = createDatabase([ready]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    await processVideoGeneration(22, { retryMissingScenes: true });
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(database.scenes[0]).toEqual(ready);
    expect(mocks.composeStorybookVideo).toHaveBeenCalledOnce();
  });
  it("does not touch a finished canonical video even when a stock recipe is selected", async () => {
    const database = createDatabase([completedScene()]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ videoKey: "orders/22/videos/complete.mp4" }));
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    await processVideoGeneration(22, { retryMissingScenes: true });
    expect(mocks.getOrderExperience).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    expect(database.sceneSets).toHaveLength(0);
  });
  it("does no frozen stock narrator/provider work after losing a duplicate-generation claim", async () => {
    const database = createDatabase([], 0);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockResolvedValue(stockSnapshot());
    await processVideoGeneration(22);
    expect(mocks.getOrderExperience).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
  });
  it("fails closed on a present but unreadable stock snapshot before any provider calls", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockRejectedValue(new Error("Corrupt saved narrator settings"));
    await expect(processVideoGeneration(22)).rejects.toThrow("Corrupt saved narrator settings");
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(database.orderSets).toContainEqual(expect.objectContaining({ status: "failed" }));
  });

  it("renews a reclaimed old lease to DB now before a second worker can start, including same-second heartbeats", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T03:00:00.850Z"));
    const database = createDatabase([completedScene()]);
    database.state.status = "processing";
    database.state.updatedAt = new Date("2026-12-08T01:00:00Z");
    mocks.getOrderById.mockImplementation(async () => ({ ...database.state }));
    mocks.getDb.mockResolvedValue(database.db);
    let release!: (value: Buffer) => void;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    mocks.composeStorybookVideo.mockImplementation(() => new Promise(resolve => { release = resolve; started(); }));
    const first = processVideoGeneration(22);
    await ready;
    expect(database.state.updatedAt.toISOString()).toBe("2026-12-08T03:00:01.000Z");
    await processVideoGeneration(22); // The local active guard must also hold.
    vi.resetModules();
    const secondProcess = await import("./videoGenerationJob");
    await secondProcess.processVideoGeneration(22);
    expect(mocks.composeStorybookVideo).toHaveBeenCalledOnce();
    expect(database.orderWrites.at(-1)?.affectedRows).toBe(0);
    release(Buffer.from("video"));
    await first;
    expect(database.state.status).toBe("completed");
    expect(database.state.updatedAt.toISOString()).toBe("2026-12-08T03:00:03.000Z");
    expect(isVideoGenerating(22)).toBe(false);
    const successful = database.orderWrites.filter(write => write.affectedRows === 1);
    expect(findEqValue(successful[1].condition, mocks.orders.updatedAt)).toEqual(new Date("2026-12-08T03:00:00Z"));
    expect(findEqValue(successful[2].condition, mocks.orders.updatedAt)).toEqual(new Date("2026-12-08T03:00:01Z"));
    expect(findEqValue(successful[3].condition, mocks.orders.updatedAt)).toEqual(new Date("2026-12-08T03:00:02Z"));
  });

  it("fails closed on a lost heartbeat and cannot release or overwrite the new owner's error", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockImplementationOnce(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      database.state.errorMessage = "Story: a newer owner";
      return null;
    });
    await expect(processVideoGeneration(22)).rejects.toThrow("ownership was lost");
    expect(mocks.storageReadBytes).not.toHaveBeenCalled();
    expect(mocks.cloneVoiceWithElevenLabs).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(database.state.status).toBe("processing");
    expect(database.state.errorMessage).toBe("Story: a newer owner");
    expect(database.orderWrites.slice(-2).map(write => write.affectedRows)).toEqual([0, 0]);
    const [heartbeat, release] = database.orderWrites.slice(-2);
    expect(findEqValue(release.condition, mocks.orders.updatedAt)).toEqual(findEqValue(heartbeat.condition, mocks.orders.updatedAt));
  });

  it("fences final video completion and error release if ownership changes during upload", async () => {
    const database = createDatabase([completedScene()]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.storagePut.mockImplementationOnce(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      database.state.videoKey = "new-owner.mp4";
      database.state.videoUrl = "https://metadata.invalid/new-owner.mp4";
      database.state.status = "completed";
      database.state.errorMessage = "preserve new owner";
      return { key: "obsolete.mp4", url: "https://metadata.invalid/obsolete.mp4" };
    });
    await expect(processVideoGeneration(22)).rejects.toThrow("ownership was lost");
    expect(database.state.videoKey).toBe("new-owner.mp4");
    expect(database.state.errorMessage).toBe("preserve new owner");
    expect(database.state.status).toBe("completed");
    expect(database.orderWrites.slice(-2).map(write => write.affectedRows)).toEqual([0, 0]);
  });

  it("fences partial-scene release and its display error in one write", async () => {
    const database = createDatabase([{ ...completedScene(), status: "failed", illustrationKey: null, illustrationUrl: null }]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockImplementationOnce(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      database.state.errorMessage = "Image: preserve new owner";
      return null;
    });
    await processVideoGeneration(22);
    expect(database.orderWrites).toHaveLength(2);
    expect(database.orderWrites[1].affectedRows).toBe(0);
    expect(database.state.status).toBe("processing");
    expect(database.state.errorMessage).toBe("Image: preserve new owner");
    expect(mocks.generateImage).not.toHaveBeenCalled();
  });

  it("never performs an unfenced scheduler error write after losing ownership", async () => {
    vi.useFakeTimers();
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockImplementationOnce(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      database.state.errorMessage = "Story: concurrent owner";
      throw new Error("stale worker error");
    });
    scheduleVideoGeneration(22);
    scheduleVideoGeneration(22);
    await vi.advanceTimersByTimeAsync(2000);
    expect(database.orderWrites).toHaveLength(2);
    expect(database.orderWrites[1].affectedRows).toBe(0);
    expect(database.state.errorMessage).toBe("Story: concurrent owner");
    expect(isVideoGenerating(22)).toBe(false);
  });

  it("fences a canonical-video status backfill against its observed key and timestamp", async () => {
    const database = createDatabase();
    database.state.status = "failed";
    database.state.videoKey = "existing.mp4";
    mocks.getOrderById.mockResolvedValue({ ...database.state });
    database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22);
    expect(database.orderWrites[0].affectedRows).toBe(0);
    expect(database.state.status).toBe("failed");
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });

  it.each([
    { generatedImageKey: null, generatedImageUrl: "https://legacy.invalid/character.png" },
    { videoUrl: "https://legacy.invalid/existing.mp4" },
  ])("blocks URL-only legacy order media rather than silently replacing it: %j", async overrides => {
    mocks.getOrderById.mockResolvedValue(order(overrides));
    await processVideoGeneration(22);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.getOrderExperience).not.toHaveBeenCalled();
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });

  it.each(["illustration", "narration"])("blocks URL-only legacy %s scenes even on explicit retry", async media => {
    const database = createDatabase([{ ...completedScene(), [`${media}Key`]: null }]);
    mocks.getDb.mockResolvedValue(database.db);
    await expect(processVideoGeneration(22, { retryMissingScenes: true })).rejects.toThrow("canonical-key recovery");
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    expect(database.sceneSets).toHaveLength(0);
  });

  it("does not save stale scene media or mark it failed when the order lease changes during image generation", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.generateImage.mockImplementationOnce(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      return { key: "obsolete-scene.png", url: "https://metadata.invalid/obsolete.png" };
    });
    await expect(processVideoGeneration(22)).rejects.toThrow("ownership was lost");
    expect(database.sceneSets).toEqual([{ status: "generating_image" }]);
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
  });

  it("updates the tracked fence when saving a cloned voice so later completion still owns the order", async () => {
    const database = createDatabase();
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderById.mockResolvedValue(order({ voiceSampleKey: "orders/22/voice.webm" }));
    mocks.cloneVoiceWithElevenLabs.mockResolvedValueOnce("new-custom-voice");
    await processVideoGeneration(22);
    expect(database.state.elevenlabsVoiceId).toBe("new-custom-voice");
    expect(database.state.status).toBe("completed");
    expect(database.orderWrites.every(write => write.affectedRows === 1)).toBe(true);
  });

  it("keeps a processing video exactly at the 30-minute stale boundary ineligible", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T03:00:00Z"));
    const database = createDatabase([completedScene()]);
    database.state.status = "processing";
    database.state.updatedAt = new Date("2026-12-08T02:30:00Z");
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22);
    expect(mocks.composeStorybookVideo).not.toHaveBeenCalled();
    database.state.updatedAt = new Date("2026-12-08T02:29:59Z");
    await processVideoGeneration(22);
    expect(mocks.composeStorybookVideo).toHaveBeenCalledOnce();
  });

  it("keeps same-second release and reacquisition fences distinct without erasing unrelated errors", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T03:00:00Z"));
    const database = createDatabase([completedScene()]);
    mocks.getDb.mockResolvedValue(database.db);
    mocks.getOrderExperience.mockRejectedValueOnce(new Error("sidecar temporarily unreadable"));
    await expect(processVideoGeneration(22)).rejects.toThrow("sidecar temporarily unreadable");
    expect(database.state.updatedAt.toISOString()).toBe("2026-12-08T03:00:02.000Z");
    expect(database.state.errorMessage).toBe("Video: generation failed. Please try again.");
    database.state.errorMessage = "Story: must remain visible";
    await processVideoGeneration(22);
    expect(database.state.updatedAt.toISOString()).toBe("2026-12-08T03:00:06.000Z");
    expect(database.state.errorMessage).toBe("Story: must remain visible");
    expect(database.state.status).toBe("completed");
    expect(database.orderWrites.every(write => write.affectedRows === 1)).toBe(true);
  });

  it("reuses a complete canonical scene instead of blocking on obsolete URL-only duplicate rows", async () => {
    const canonical = completedScene(2);
    const obsolete = { ...completedScene(1), sceneIndex: canonical.sceneIndex, status: "failed", illustrationKey: null };
    const database = createDatabase([obsolete, canonical]);
    mocks.getDb.mockResolvedValue(database.db);
    await processVideoGeneration(22);
    expect(mocks.composeStorybookVideo).toHaveBeenCalledWith([
      expect.objectContaining({ illustrationKey: canonical.illustrationKey, narrationKey: canonical.narrationKey }),
    ], "adventure");
    expect(mocks.generateImage).not.toHaveBeenCalled();
    expect(mocks.generateNarration).not.toHaveBeenCalled();
    expect(database.sceneSets).toHaveLength(0);
  });
});
