import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile, writeFile } from "node:fs/promises";
import type { StockNarratorRecipe } from "../../shared/experienceCatalog";
const m = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), edge: vi.fn(), execFile: vi.fn() }));
vi.mock("axios", () => ({ default: { post: m.post } }));
vi.mock("../storage", () => ({ storagePut: m.put, storageReadBytes: vi.fn() }));
vi.mock("edge-tts-universal", () => ({ EdgeTTS: class { constructor() { m.edge(); } } }));
vi.mock("node:child_process", () => ({ execFile: m.execFile }));
vi.mock("nanoid", () => ({ nanoid: () => "offline-id" }));
vi.mock("./storageNamespace", () => ({ getStorageNamespace: () => "orders/22" }));
import {
  getLegacyStockNarratorRecipe,
  getStockNarratorDefinition,
  stockNarratorRecipeSchema,
  synthesizeStockNarrator,
  ROBOT_CHORUS_V1_FILTER,
} from "./stockNarrators";
import { generateNarration } from "./ttsService";
import { NARRATOR_CHOICES } from "../../shared/narratorPresets";

const sampleText = "Ready for an adventure? A tiny star needs our help. Let's bring its sparkle back together!";
const bubblesV2: StockNarratorRecipe = {
  version: 2,
  provider: "elevenlabs",
  voiceId: "g7LVvkPWALzPxOQbF6OE",
  modelId: "eleven_v4",
  voiceSettings: { stability: 0.46, similarity_boost: 0.75 },
  delivery: "playfully-v1",
  effect: { version: "none-v1" },
};
const poppyV3: StockNarratorRecipe = {
  version: 3,
  provider: "elevenlabs",
  voiceId: "BlgEcC0TfWpBak7FmvHW",
  modelId: "eleven_v4",
  voiceSettings: { stability: 0.4, similarity_boost: 0.75 },
  delivery: "cheerful-v1",
  effect: { version: "none-v1" },
};
const daisyV3: StockNarratorRecipe = {
  version: 3,
  provider: "elevenlabs",
  voiceId: "7YaUDeaStRuoYg3FKsmU",
  modelId: "eleven_v4",
  voiceSettings: { stability: 0.42, similarity_boost: 0.75 },
  delivery: "sweet-v1",
  effect: { version: "none-v1" },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ELEVENLABS_API_KEY", "offline-placeholder");
  m.post.mockResolvedValue({ data: Buffer.from("native-mp3") });
  m.put.mockResolvedValue({ url: "https://metadata.invalid/stock.mp3" });
  m.execFile.mockImplementation((_program, args, _options, callback) => {
    readFile(args[args.indexOf("-i") + 1]).then(bytes => {
      expect(bytes).toEqual(Buffer.from("native-mp3"));
      return writeFile(args.at(-1), Buffer.from("effect-mp3"));
    }).then(() => callback(null, "", ""), callback);
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("approved stock narrator runtime and public sample contract", () => {
  it("uses v2 for new Bubbles selections and expressive v3 voices for the other two slots", () => {
    expect(getStockNarratorDefinition("playful").recipe).toEqual(bubblesV2);
    expect(getStockNarratorDefinition("robot").recipe).toEqual(poppyV3);
    expect(getStockNarratorDefinition("bedtime").recipe).toEqual(daisyV3);
    for (const id of ["robot", "bedtime"] as const) {
      expect(getStockNarratorDefinition(id).recipe.version).toBe(3);
      expect(getStockNarratorDefinition(id).recipe.effect.version).toBe("none-v1");
      // Beep and Luna's original recipes stay frozen for saved orders only.
      expect(getStockNarratorDefinition(id).recipe).not.toEqual(getLegacyStockNarratorRecipe(id));
    }
  });
  it("sends the exact native playful prefix, v4 model and only the two frozen supported controls", async () => {
    expect(sampleText).toHaveLength(90);
    const bytes = await synthesizeStockNarrator(sampleText, getStockNarratorDefinition("playful").recipe);
    expect(bytes).toEqual(Buffer.from("native-mp3"));
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post).toHaveBeenCalledWith(
      "https://api.elevenlabs.io/v1/text-to-speech/g7LVvkPWALzPxOQbF6OE?output_format=mp3_44100_128",
      {
        text: `[playfully] ${sampleText}`,
        model_id: "eleven_v4",
        voice_settings: { stability: 0.46, similarity_boost: 0.75 },
      },
      {
        headers: { "xi-api-key": "offline-placeholder", "Content-Type": "application/json", Accept: "audio/mpeg" },
        responseType: "arraybuffer", timeout: 60_000,
      }
    );
    expect(m.execFile).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
    expect(m.edge).not.toHaveBeenCalled();
  });
  it("routes new-order Bubbles through the same native v4 recipe and uploads only the returned MP3", async () => {
    await generateNarration("A new scene.", 7, 22, { stockRecipe: getStockNarratorDefinition("playful").recipe });
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post.mock.calls[0][1]).toEqual({
      text: "[playfully] A new scene.", model_id: "eleven_v4",
      voice_settings: { stability: 0.46, similarity_boost: 0.75 },
    });
    expect(m.put).toHaveBeenCalledOnce();
    expect(m.put).toHaveBeenCalledWith("orders/22/narration/offline-id-stock-narration.mp3", Buffer.from("native-mp3"), "audio/mpeg");
    expect(m.edge).not.toHaveBeenCalled();
  });
  it.each([
    ["playful", "g7LVvkPWALzPxOQbF6OE", 0.45, 0.45, 1.02],
    ["robot", "gOupLcAkjEnguROwi4oS", 0.75, 0.1, 0.98],
    ["bedtime", "OZ0L6eISlOejga3XjDFt", 0.65, 0.2, 0.9],
  ] as const)("sends saved v1 %s's exact original native voice/model/settings without adding a cue", async (id, voiceId, stability, style, speed) => {
    const recipe = getLegacyStockNarratorRecipe(id);
    await generateNarration("A fictional sample adventure.", 7, 22, { stockRecipe: recipe });
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post).toHaveBeenCalledWith(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
      {
        text: "A fictional sample adventure.", model_id: "eleven_multilingual_v2",
        voice_settings: { stability, similarity_boost: 0.8, style, speed, use_speaker_boost: true },
      },
      {
        headers: { "xi-api-key": "offline-placeholder", "Content-Type": "application/json", Accept: "audio/mpeg" },
        responseType: "arraybuffer", timeout: 60_000,
      }
    );
    expect(m.put.mock.calls[0][1]).toEqual(Buffer.from(id === "robot" ? "effect-mp3" : "native-mp3"));
    expect(m.edge).not.toHaveBeenCalled();
  });
  it.each([
    ["robot", "BlgEcC0TfWpBak7FmvHW", "cheerful-v1", "[excited, playful storytelling] ", 0.4, 0.75],
    ["bedtime", "7YaUDeaStRuoYg3FKsmU", "sweet-v1", "[warm, sweet storytelling] ", 0.42, 0.75],
  ] as const)("sends new cheerful %s's v4 voice with its frozen delivery cue and only the two v4 controls", async (id, voiceId, delivery, cue, stability, similarity) => {
    const recipe = getStockNarratorDefinition(id).recipe;
    expect(recipe).toMatchObject({ version: 3, modelId: "eleven_v4", delivery });
    await generateNarration("A cheerful sample adventure.", 7, 22, { stockRecipe: recipe });
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post).toHaveBeenCalledWith(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
      {
        text: `${cue}A cheerful sample adventure.`, model_id: "eleven_v4",
        voice_settings: { stability, similarity_boost: similarity },
      },
      {
        headers: { "xi-api-key": "offline-placeholder", "Content-Type": "application/json", Accept: "audio/mpeg" },
        responseType: "arraybuffer", timeout: 60_000,
      }
    );
    expect(m.execFile).not.toHaveBeenCalled();
    expect(m.put.mock.calls[0][1]).toEqual(Buffer.from("native-mp3"));
    expect(m.edge).not.toHaveBeenCalled();
  });
  it("keeps public discovery free of private provider recipes", async () => {
    expect(NARRATOR_CHOICES.map(choice => [choice.id, choice.name, choice.label, choice.samplePath])).toEqual([
      ["playful", "Bubbles", "Playful Storyteller", "/audio/narrators/bubbles-animated-v4.mp3"],
      ["robot", "Poppy", "Cheerful Storyteller", "/audio/narrators/poppy-cheerful-v2.mp3"],
      ["bedtime", "Daisy", "Sweet Storyteller", "/audio/narrators/daisy-sweet-v2.mp3"],
    ]);
    for (const choice of NARRATOR_CHOICES) {
      expect(Object.keys(choice).sort()).toEqual(["description", "id", "label", "name", "samplePath"]);
      const clip = await readFile(new URL(`../../client/public${choice.samplePath}`, import.meta.url));
      expect(clip.length).toBeGreaterThan(1_000);
      expect(clip.subarray(0, 3).toString("ascii")).toBe("ID3");
    }
    expect(JSON.stringify(NARRATOR_CHOICES)).not.toMatch(/recipe|voiceId|modelId|voiceSettings|elevenlabs|playfully-v1/i);
  });
  it("uses the unchanged frozen Beep effect only for saved legacy recipes and uploads effected MP3 bytes", async () => {
    const recipe = getLegacyStockNarratorRecipe("robot");
    expect(recipe.effect.version).toBe("robot-chorus-v1");
    expect(ROBOT_CHORUS_V1_FILTER).toBe("chorus=0.85:0.9:18:0.10:0.35:0.4");
    const sample = await synthesizeStockNarrator("Beep's sample.", recipe);
    await generateNarration("Beep's scene.", 7, 22, { stockRecipe: recipe });
    expect(m.execFile).toHaveBeenCalledTimes(2);
    for (const call of m.execFile.mock.calls) {
      expect(call[0]).toBe("ffmpeg");
      expect(call[1]).toEqual(expect.arrayContaining(["-af", ROBOT_CHORUS_V1_FILTER, "libmp3lame", "128k"]));
    }
    expect(m.put).toHaveBeenCalledWith("orders/22/narration/offline-id-stock-narration.mp3", sample, "audio/mpeg");
  });
  it("uses saved v1 Bubbles voice/model/settings instead of upgrading to today's v2 choice", async () => {
    const frozen = getLegacyStockNarratorRecipe("playful");
    frozen.voiceId = "AAAAAAAAAAAAAAAAAAAA";
    frozen.voiceSettings.speed = 0.88;
    frozen.voiceSettings.style = 0.3;
    frozen.voiceSettings.use_speaker_boost = false;
    await generateNarration("Saved order scene.", 7, 22, { stockRecipe: frozen });
    expect(getStockNarratorDefinition("playful").recipe.version).toBe(2);
    expect(m.post.mock.calls[0][0]).toContain("/text-to-speech/AAAAAAAAAAAAAAAAAAAA?");
    expect(m.post.mock.calls[0][1]).toEqual({ text: "Saved order scene.", model_id: frozen.modelId, voice_settings: frozen.voiceSettings });
    expect(m.execFile).not.toHaveBeenCalled();
  });
  it("uses saved v2 settings rather than re-resolving native account or preset defaults", async () => {
    const frozen = getStockNarratorDefinition("playful").recipe;
    frozen.voiceSettings.stability = 0.52;
    frozen.voiceSettings.similarity_boost = 0.71;
    await synthesizeStockNarrator("Saved v2 scene.", frozen);
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post.mock.calls[0][1]).toEqual({
      text: "[playfully] Saved v2 scene.", model_id: "eleven_v4",
      voice_settings: { stability: 0.52, similarity_boost: 0.71 },
    });
    expect(getStockNarratorDefinition("playful").recipe).toEqual(bubblesV2);
  });
  it.each(["playful", "robot", "bedtime"] as const)("returns fresh defensive definitions and legacy recipes for %s", id => {
    for (const getRecipe of [() => getStockNarratorDefinition(id).recipe, () => getLegacyStockNarratorRecipe(id)]) {
      const first = getRecipe();
      const expected = structuredClone(first);
      const second = getRecipe();
      expect(second).not.toBe(first);
      expect(second.voiceSettings).not.toBe(first.voiceSettings);
      expect(second.effect).not.toBe(first.effect);
      first.voiceSettings.stability = 0.01;
      first.voiceSettings.similarity_boost = 0.02;
      first.effect.version = "none-v1";
      expect(getRecipe()).toEqual(expected);
    }
    const definition = getStockNarratorDefinition(id);
    definition.name = "Changed caller copy";
    definition.samplePath = "/caller-copy.mp3";
    expect(getStockNarratorDefinition(id).name).toBe(NARRATOR_CHOICES.find(choice => choice.id === id)!.name);
    expect(getStockNarratorDefinition(id).samplePath).toBe(NARRATOR_CHOICES.find(choice => choice.id === id)!.samplePath);
  });
  it.each(["playful", "robot", "bedtime"] as const)("never substitutes legacy, Edge, or another voice after an explicitly selected %s failure", async id => {
    m.post.mockRejectedValue(new Error("PRIVATE PROVIDER ERROR"));
    await expect(generateNarration("Scene.", 7, 22, { stockRecipe: getStockNarratorDefinition(id).recipe }))
      .rejects.toThrow("Selected stock narrator could not be generated. Please try again.");
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.edge).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });
  it("sanitizes native errors at the synthesizer boundary", async () => {
    m.post.mockRejectedValue(new Error("PRIVATE PROVIDER ERROR"));
    await expect(synthesizeStockNarrator("Scene.", bubblesV2)).rejects.toThrow(/^Selected stock narrator could not be generated\. Please try again\.$/);
  });
  it("fails clearly before any native request when credentials or recipe are unavailable", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    await expect(generateNarration("Scene.", 7, 22, { stockRecipe: getStockNarratorDefinition("playful").recipe })).rejects.toThrow("Selected stock narrator");
    vi.stubEnv("ELEVENLABS_API_KEY", "offline-placeholder");
    const invalid = getLegacyStockNarratorRecipe("playful");
    invalid.voiceSettings.speed = 999;
    await expect(synthesizeStockNarrator("Scene.", invalid)).rejects.toThrow("invalid");
    expect(m.post).not.toHaveBeenCalled();
    expect(m.edge).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });
  it("does not silently omit a saved legacy Beep effect when local processing fails", async () => {
    m.execFile.mockImplementation((_program, _args, _options, callback) => callback(new Error("ffmpeg failed")));
    await expect(generateNarration("Scene.", 7, 22, { stockRecipe: getLegacyStockNarratorRecipe("robot") })).rejects.toThrow("Selected stock narrator");
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.put).not.toHaveBeenCalled();
    expect(m.edge).not.toHaveBeenCalled();
  });
  it.each(["playful", "bedtime"] as const)("rejects empty native %s audio without substitution or storage", async id => {
    m.post.mockResolvedValue({ data: Buffer.alloc(0) });
    await expect(generateNarration("Scene.", 7, 22, { stockRecipe: getStockNarratorDefinition(id).recipe })).rejects.toThrow("Selected stock narrator");
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.put).not.toHaveBeenCalled();
    expect(m.edge).not.toHaveBeenCalled();
  });
  it.each(["playful", "robot"] as const)("keeps strict selected-personal priority over a supplied %s stock recipe", async id => {
    await generateNarration("Personal scene.", 7, 22, { elevenlabsVoiceId: "saved-custom", requireCustomVoice: true, stockRecipe: getStockNarratorDefinition(id).recipe });
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/text-to-speech/saved-custom");
    expect(m.post.mock.calls[0][1]).toEqual({
      text: "[warm, playful storytelling] Personal scene.", model_id: "eleven_v4",
      voice_settings: { stability: 0.46, similarity_boost: 0.75 },
    });
    expect(m.execFile).not.toHaveBeenCalled();
  });
  it.each(["missing voice", "missing credentials", "provider failure"])("never falls through from selected personal to native Bubbles on %s", async failure => {
    if (failure === "missing credentials") vi.stubEnv("ELEVENLABS_API_KEY", "");
    if (failure === "provider failure") m.post.mockRejectedValue(new Error("PRIVATE PROVIDER ERROR"));
    await expect(generateNarration("Personal scene.", 7, 22, {
      elevenlabsVoiceId: failure === "missing voice" ? undefined : "saved-custom",
      requireCustomVoice: true, stockRecipe: getStockNarratorDefinition("playful").recipe,
    })).rejects.toThrow(failure === "provider failure" ? "Custom voice narration failed" : "Custom voice narration is unavailable");
    // A provider failure retries the same cloned voice once on the legacy model.
    expect(m.post).toHaveBeenCalledTimes(failure === "provider failure" ? 2 : 0);
    for (const call of m.post.mock.calls) {
      expect(call[0]).toBe("https://api.elevenlabs.io/v1/text-to-speech/saved-custom");
    }
    expect(m.put).not.toHaveBeenCalled();
    expect(m.edge).not.toHaveBeenCalled();
  });
  it("retains the exact original stock default request for a legacy call with no recipe", async () => {
    await generateNarration("Old order scene.", 7, 22);
    expect(m.post).toHaveBeenCalledOnce();
    expect(m.post).toHaveBeenCalledWith(
      "https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL",
      {
        text: "Old order scene.", model_id: "eleven_multilingual_v2",
        voice_settings: { stability: 0.65, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true },
      },
      {
        headers: { "xi-api-key": "offline-placeholder", "Content-Type": "application/json", Accept: "audio/mpeg" },
        responseType: "arraybuffer", timeout: 60_000,
      }
    );
  });
});

describe("strict saved recipe versions and native cue safety", () => {
  const v1 = getLegacyStockNarratorRecipe("playful");
  it("accepts all original v1 recipes and the new native recipe without stripping fields", () => {
    for (const id of ["playful", "robot", "bedtime"] as const) {
      const recipe = getLegacyStockNarratorRecipe(id);
      expect(stockNarratorRecipeSchema.parse(recipe)).toEqual(recipe);
    }
    expect(stockNarratorRecipeSchema.parse(bubblesV2)).toEqual(bubblesV2);
    expect(stockNarratorRecipeSchema.parse(poppyV3)).toEqual(poppyV3);
    expect(stockNarratorRecipeSchema.parse(daisyV3)).toEqual(daisyV3);
  });
  it.each([
    ["v1/v4 model hybrid", { ...v1, modelId: "eleven_v4" }],
    ["v2/legacy model hybrid", { ...bubblesV2, modelId: "eleven_multilingual_v2" }],
    ["v1 with only v4 controls", { ...v1, voiceSettings: bubblesV2.voiceSettings }],
    ["v2 with five legacy controls", { ...bubblesV2, voiceSettings: v1.voiceSettings }],
    ["v2 style", { ...bubblesV2, voiceSettings: { ...bubblesV2.voiceSettings, style: 0.45 } }],
    ["v2 speed", { ...bubblesV2, voiceSettings: { ...bubblesV2.voiceSettings, speed: 1.02 } }],
    ["v2 speaker boost", { ...bubblesV2, voiceSettings: { ...bubblesV2.voiceSettings, use_speaker_boost: true } }],
    ["v1 delivery", { ...v1, delivery: "playfully-v1" }],
    ["v2 cheerful delivery", { ...bubblesV2, delivery: "cheerful-v1" }],
    ["v3 with legacy model", { ...poppyV3, modelId: "eleven_multilingual_v2" }],
    ["v3 with five legacy controls", { ...poppyV3, voiceSettings: v1.voiceSettings }],
    ["v3 style", { ...poppyV3, voiceSettings: { ...poppyV3.voiceSettings, style: 0.45 } }],
    ["v3 speed", { ...poppyV3, voiceSettings: { ...poppyV3.voiceSettings, speed: 1.08 } }],
    ["v3 speaker boost", { ...poppyV3, voiceSettings: { ...poppyV3.voiceSettings, use_speaker_boost: true } }],
    ["v3 voice with another voice's cue", { ...poppyV3, delivery: "sweet-v1" }],
    ["v3 cue with another voice", { ...poppyV3, voiceId: "7YaUDeaStRuoYg3FKsmU" }],
    ["v3 with Bubbles' voice", { ...poppyV3, voiceId: "g7LVvkPWALzPxOQbF6OE" }],
    ["v3 with Bubbles' delivery", { ...poppyV3, delivery: "playfully-v1" }],
    ["v3 with a bracket cue", { ...poppyV3, delivery: "[excited] " }],
    ["v3 with a legacy effect", { ...poppyV3, effect: { version: "robot-chorus-v1" } }],
    ["v3 extra property", { ...poppyV3, prefix: "[shouting] " }],
    ["arbitrary prefix", { ...bubblesV2, prefix: "[shouting] " }],
    ["v1 extra property", { ...v1, arbitrary: true }],
    ["v1 extra nested property", { ...v1, voiceSettings: { ...v1.voiceSettings, arbitrary: true } }],
    ["effect extra property", { ...bubblesV2, effect: { version: "none-v1", filter: "unsafe" } }],
    ["v2 robot effect", { ...bubblesV2, effect: { version: "robot-chorus-v1" } }],
    ["unknown version", { ...bubblesV2, version: 3 }],
    ["string version", { ...bubblesV2, version: "2" }],
    ["unsupported model", { ...bubblesV2, modelId: "eleven_turbo_v2_5" }],
    ["unsupported provider", { ...bubblesV2, provider: "edge" }],
    ["non-Bubbles v4 voice", { ...bubblesV2, voiceId: "gOupLcAkjEnguROwi4oS" }],
    ["missing similarity", { ...bubblesV2, voiceSettings: { stability: 0.46 } }],
    ["invalid stability", { ...bubblesV2, voiceSettings: { stability: -0.1, similarity_boost: 0.75 } }],
    ["invalid similarity", { ...bubblesV2, voiceSettings: { stability: 0.46, similarity_boost: 1.1 } }],
    ["coerced stability", { ...bubblesV2, voiceSettings: { stability: "0.46", similarity_boost: 0.75 } }],
    ["infinite stability", { ...bubblesV2, voiceSettings: { stability: Infinity, similarity_boost: 0.75 } }],
  ])("rejects %s before any native request or storage", async (_name, recipe) => {
    expect(stockNarratorRecipeSchema.safeParse(recipe).success).toBe(false);
    await expect(synthesizeStockNarrator("Scene.", recipe as StockNarratorRecipe)).rejects.toThrow("invalid");
    expect(m.post).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
    expect(m.execFile).not.toHaveBeenCalled();
  });
  it.each([undefined, "playfully", "[playfully]", "[shouting]", "playfully-v2", "playfully-v1\n", "playfully-v1 [shouting]", { prefix: "[playfully]" }])("rejects non-exact delivery %j", async delivery => {
    const recipe = { ...bubblesV2, delivery };
    expect(stockNarratorRecipeSchema.safeParse(recipe).success).toBe(false);
    await expect(synthesizeStockNarrator("Scene.", recipe as StockNarratorRecipe)).rejects.toThrow("invalid");
    expect(m.post).not.toHaveBeenCalled();
  });
  it.each(["[shouting] Scene.", "[playfully] Scene.", "Scene [whispers].", "Unclosed [tag", "Closing tag]", "", "   "])("rejects caller-supplied native tags or empty v2 text %j", async text => {
    await expect(synthesizeStockNarrator(text, bubblesV2)).rejects.toThrow("invalid");
    expect(m.post).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });
  it.each(["[shouting] Scene.", "[excited, playful storytelling] Scene.", "Scene [whispers].", "Unclosed [tag", "Closing tag]", "", "   "])("rejects caller-supplied native tags or empty v3 text %j", async text => {
    for (const recipe of [poppyV3, daisyV3]) {
      await expect(synthesizeStockNarrator(text, recipe)).rejects.toThrow("invalid");
    }
    expect(m.post).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });
  it("leaves historical v1 text unchanged, including literal brackets", async () => {
    await synthesizeStockNarrator("An old [literal] scene.", v1);
    expect(m.post.mock.calls[0][1].text).toBe("An old [literal] scene.");
  });
});

// One-time public-generation authorization/receipt checks stay in the isolated
// test project with its generator. This production tree ships finished media only.
