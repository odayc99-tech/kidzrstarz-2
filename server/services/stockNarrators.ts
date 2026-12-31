import axios from "axios";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { NARRATOR_CHOICES, NARRATOR_PRESET_IDS, type NarratorChoice, type NarratorPresetId } from "../../shared/narratorPresets";
import type { StockNarratorRecipe, StockNarratorRecipeV1, StockNarratorRecipeV2, StockNarratorRecipeV3 } from "../../shared/experienceCatalog";

export type { StockNarratorRecipe } from "../../shared/experienceCatalog";
export type StockNarratorDefinition = NarratorChoice & { recipe: StockNarratorRecipe };
export const narratorSelectionIdSchema = z.enum([...NARRATOR_PRESET_IDS, "personal"]);

/** Validate saved recipes structurally, not by consulting today's preset settings. */
const stockNarratorRecipeV1Schema = z.object({
  version: z.literal(1),
  provider: z.literal("elevenlabs"),
  voiceId: z.string().regex(/^[A-Za-z0-9]{20}$/),
  modelId: z.literal("eleven_multilingual_v2"),
  voiceSettings: z.object({
    stability: z.number().min(0).max(1),
    similarity_boost: z.number().min(0).max(1),
    style: z.number().min(0).max(1),
    speed: z.number().min(0.7).max(1.2),
    use_speaker_boost: z.boolean(),
  }).strict(),
  effect: z.object({ version: z.enum(["none-v1", "robot-chorus-v1"]) }).strict(),
}).strict();

const stockNarratorRecipeV2Schema = z.object({
  version: z.literal(2),
  provider: z.literal("elevenlabs"),
  voiceId: z.literal("g7LVvkPWALzPxOQbF6OE"),
  modelId: z.literal("eleven_v4"),
  voiceSettings: z.object({
    stability: z.number().min(0).max(1),
    similarity_boost: z.number().min(0).max(1),
  }).strict(),
  delivery: z.literal("playfully-v1"),
  effect: z.object({ version: z.literal("none-v1") }).strict(),
}).strict();

const stockNarratorRecipeV3Schema = z.object({
  version: z.literal(3),
  provider: z.literal("elevenlabs"),
  voiceId: z.enum(["BlgEcC0TfWpBak7FmvHW", "7YaUDeaStRuoYg3FKsmU"]),
  modelId: z.literal("eleven_v4"),
  voiceSettings: z.object({
    stability: z.number().min(0).max(1),
    similarity_boost: z.number().min(0).max(1),
  }).strict(),
  delivery: z.enum(["cheerful-v1", "sweet-v1"]),
  effect: z.object({ version: z.literal("none-v1") }).strict(),
}).strict();

/**
 * Frozen native delivery cues for Eleven v4 recipes. v4 reads bracketed audio
 * tags as performance direction; only these versioned, allowlisted cues are
 * ever sent, and story text may never add its own. Never edit a shipped cue.
 */
const STOCK_NARRATOR_DELIVERY_CUES: Record<
  StockNarratorRecipeV2["delivery"] | StockNarratorRecipeV3["delivery"],
  string
> = {
  "playfully-v1": "[playfully] ",
  "cheerful-v1": "[excited, playful storytelling] ",
  "sweet-v1": "[warm, sweet storytelling] ",
};

/** Each cheerful v4 storyteller has exactly one delivery cue that belongs to it. */
const V3_VOICE_BY_DELIVERY: Record<StockNarratorRecipeV3["delivery"], StockNarratorRecipeV3["voiceId"]> = {
  "cheerful-v1": "BlgEcC0TfWpBak7FmvHW",
  "sweet-v1": "7YaUDeaStRuoYg3FKsmU",
};

export const stockNarratorRecipeSchema = z.discriminatedUnion("version", [
  stockNarratorRecipeV1Schema,
  stockNarratorRecipeV2Schema,
  stockNarratorRecipeV3Schema,
]).superRefine((recipe, ctx) => {
  if (recipe.version === 3 && V3_VOICE_BY_DELIVERY[recipe.delivery] !== recipe.voiceId) {
    ctx.addIssue({
      code: "custom",
      message: "Stock narrator delivery cue does not belong to this voice",
    });
  }
});

// Original approved recipes are independent of today's customer selections.
const legacySpecifications: Record<NarratorPresetId, { voiceId: string; stability: number; style: number; speed: number }> = {
  playful: { voiceId: "g7LVvkPWALzPxOQbF6OE", stability: 0.45, style: 0.45, speed: 1.02 },
  robot: { voiceId: "gOupLcAkjEnguROwi4oS", stability: 0.75, style: 0.1, speed: 0.98 },
  bedtime: { voiceId: "OZ0L6eISlOejga3XjDFt", stability: 0.65, style: 0.2, speed: 0.9 },
};

/** Fresh original v1 spec, including property order for historical receipt hashes. */
export function getLegacyStockNarratorRecipe(id: NarratorPresetId): StockNarratorRecipeV1 {
  const spec = Object.hasOwn(legacySpecifications, id) ? legacySpecifications[id] : undefined;
  if (!spec) throw new Error("The selected stock narrator is unavailable");
  return {
    version: 1,
    provider: "elevenlabs",
    voiceId: spec.voiceId,
    modelId: "eleven_multilingual_v2",
    voiceSettings: {
      stability: spec.stability,
      similarity_boost: 0.8,
      style: spec.style,
      speed: spec.speed,
      use_speaker_boost: true,
    },
    effect: { version: id === "robot" ? "robot-chorus-v1" : "none-v1" },
  };
}

/**
 * December 2026: the "robot" (Beep/Darian) and "bedtime" (Luna/Talia) slots were
 * re-voiced with two younger, cheerful female voices, because customers did not
 * want a robot voice or a sleepy bedtime voice. Both are ElevenLabs Voice
 * Library voices saved to My Voices (library voices use no custom voice slots).
 * - robot   -> Poppy -> Fena "Girly, Young and Sassy Hero" (young, cute, giggly)
 * - bedtime -> Daisy -> Callie "Playful, Inviting and Friendly" (young, sweet)
 * The original specifications above stay frozen for saved orders and receipts;
 * only new selections resolve to these definitions.
 *
 * Their first recipes used Eleven Multilingual v2 with a mild style setting,
 * which customers heard as flat storytelling with no real voice inflections.
 * New selections now use Eleven v4 (the expressive model Bubbles already
 * uses) with a playful native delivery cue; v4 accepts only stability and
 * similarity_boost, so the legacy style/speed fields are gone.
 */
const cheerfulSpecifications: Record<"robot" | "bedtime", {
  voiceId: StockNarratorRecipeV3["voiceId"];
  delivery: StockNarratorRecipeV3["delivery"];
  stability: number;
  similarity_boost: number;
}> = {
  robot: { voiceId: "BlgEcC0TfWpBak7FmvHW", delivery: "cheerful-v1", stability: 0.4, similarity_boost: 0.75 },
  bedtime: { voiceId: "7YaUDeaStRuoYg3FKsmU", delivery: "sweet-v1", stability: 0.42, similarity_boost: 0.75 },
};

/** Fresh expressive v3 recipe (no legacy effect): native ElevenLabs MP3 only. */
function getCheerfulStockNarratorRecipe(id: "robot" | "bedtime"): StockNarratorRecipeV3 {
  const spec = cheerfulSpecifications[id];
  return {
    version: 3,
    provider: "elevenlabs",
    voiceId: spec.voiceId,
    modelId: "eleven_v4",
    voiceSettings: {
      stability: spec.stability,
      similarity_boost: spec.similarity_boost,
    },
    delivery: spec.delivery,
    effect: { version: "none-v1" },
  };
}

/** Read-only native defaults observed for the chosen audition; never query at runtime. */
const BUBBLES_V2_SETTINGS = Object.freeze({ stability: 0.46, similarity_boost: 0.75 });

/** Fresh defensive definition on every call; never re-resolve a saved order's recipe. */
export function getStockNarratorDefinition(id: NarratorPresetId): StockNarratorDefinition {
  const choice = NARRATOR_CHOICES.find(candidate => candidate.id === id);
  if (!choice) throw new Error("The selected stock narrator is unavailable");
  const recipe: StockNarratorRecipeV2 | StockNarratorRecipeV3 = id === "playful"
    ? {
        version: 2,
        provider: "elevenlabs",
        voiceId: "g7LVvkPWALzPxOQbF6OE",
        modelId: "eleven_v4",
        voiceSettings: { ...BUBBLES_V2_SETTINGS },
        delivery: "playfully-v1",
        effect: { version: "none-v1" },
      }
    : getCheerfulStockNarratorRecipe(id);
  return {
    ...choice,
    recipe,
  };
}

// Never change an existing version's filter: historical frozen recipes depend on it.
export const ROBOT_CHORUS_V1_FILTER = "chorus=0.85:0.9:18:0.10:0.35:0.4";
const runFile = promisify(execFile);

async function applyFrozenEffect(audio: Buffer, recipe: StockNarratorRecipe): Promise<Buffer> {
  if (recipe.effect.version === "none-v1") return audio;
  const directory = await mkdtemp(path.join(tmpdir(), "kidzr-stock-narrator-"));
  try {
    const source = path.join(directory, "source.mp3");
    const target = path.join(directory, "robot.mp3");
    await writeFile(source, audio);
    await runFile("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", source,
      "-vn", "-af", ROBOT_CHORUS_V1_FILTER, "-map_metadata", "-1",
      "-codec:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "1", target,
    ], { timeout: 60_000, maxBuffer: 1024 * 1024 });
    const result = await readFile(target);
    if (result.length === 0) throw new Error("Stock narrator effect returned empty audio");
    return result;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * Native ElevenLabs MP3 synthesis shared by runtime and public sample generation.
 * No storage, cloning, voice lookup, or fallback. Calls occur only on invocation.
 */
export async function synthesizeStockNarrator(text: string, recipe: StockNarratorRecipe): Promise<Buffer> {
  const parsed = stockNarratorRecipeSchema.safeParse(recipe);
  if (!parsed.success || !text.trim()) throw new Error("Stock narrator recipe or text is invalid");
  const frozenRecipe = parsed.data;
  // v4 interprets bracketed native cues. Only the versioned, allowlisted
  // delivery cue below is accepted; story text may not carry its own tags.
  if (frozenRecipe.version !== 1 && /[\[\]]/.test(text)) {
    throw new Error("Stock narrator recipe or text is invalid");
  }
  const nativeText = frozenRecipe.version === 1
    ? text
    : `${STOCK_NARRATOR_DELIVERY_CUES[frozenRecipe.delivery]}${text}`;
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("Stock narrator is unavailable: ElevenLabs is not configured");
  try {
    const response = await axios.post(
      `https://api.elevenlabs.io/v1/text-to-speech/${frozenRecipe.voiceId}?output_format=mp3_44100_128`,
      { text: nativeText, model_id: frozenRecipe.modelId, voice_settings: frozenRecipe.voiceSettings },
      {
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        responseType: "arraybuffer", timeout: 60_000,
      }
    );
    const audio = Buffer.from(response.data);
    if (audio.length === 0) throw new Error("Empty audio");
    return await applyFrozenEffect(audio, frozenRecipe);
  } catch {
    // Never leak native-provider payloads, and never substitute a different voice.
    throw new Error("Selected stock narrator could not be generated. Please try again.");
  }
}
