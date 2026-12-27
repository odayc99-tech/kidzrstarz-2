import { EdgeTTS } from "edge-tts-universal";
import { storagePut, storageReadBytes } from "../storage";
import { nanoid } from "nanoid";
import axios from "axios";
import { getStorageNamespace } from "./storageNamespace";
import { synthesizeStockNarrator, type StockNarratorRecipe } from "./stockNarrators";
import { prepareVoiceSampleForCloning } from "./voiceSample";
import { recordVoiceCloneFailure, clearVoiceCloneFailure } from "./voiceCloneFailure";

// ─── ElevenLabs Configuration ───────────────────────────────────────────────
const ELEVENLABS_API_KEY = () => process.env.ELEVENLABS_API_KEY || "";
const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io/v1";

// Default ElevenLabs voice for children's stories (cheerful, warm)
const ELEVENLABS_DEFAULT_VOICE_ID = "EXAVITQu4vr4xnSDxMaL"; // "Sarah" - soft, warm, young female

// ─── Personal (cloned) voice settings ───────────────────────────────────────
// Eleven v4 is ElevenLabs' most accurate model for instant voice clones and
// the same model the stock "Bubbles" narrator already uses. v4 accepts only
// stability and similarity_boost; pacing and tone are directed with inline
// audio tags. The legacy multilingual settings (style 0.35, stability 0.65)
// made cloned voices sound slow and synthetic.
const PERSONAL_VOICE_MODEL = "eleven_v4";
const PERSONAL_VOICE_DELIVERY_PREFIX = "[warm, playful storytelling] ";
const PERSONAL_VOICE_SETTINGS_V4 = {
  stability: 0.46,
  similarity_boost: 0.75,
} as const;

// Same-voice retry for voices where Eleven v4 is unavailable. Tuned for
// natural pacing: no style exaggeration and a slightly quicker speed.
const PERSONAL_VOICE_FALLBACK_MODEL = "eleven_multilingual_v2";
const PERSONAL_VOICE_SETTINGS_V2 = {
  stability: 0.5,
  similarity_boost: 0.8,
  style: 0.15,
  speed: 1.06,
  use_speaker_boost: true,
} as const;

/**
 * Available cheerful, natural-sounding Edge TTS voices (fallback).
 */
export const CHILDREN_STORY_VOICES: Record<string, { name: string; gender: string; style: string }> = {
  "en-US-AnaNeural": { name: "Ana", gender: "female", style: "Young, cheerful" },
  "en-US-AriaNeural": { name: "Aria", gender: "female", style: "Expressive, warm" },
  "en-US-JennyNeural": { name: "Jenny", gender: "female", style: "Friendly, warm" },
  "en-GB-SoniaNeural": { name: "Sonia", gender: "female", style: "Warm, British" },
  "en-US-GuyNeural": { name: "Guy", gender: "male", style: "Friendly, warm" },
  "en-US-DavisNeural": { name: "Davis", gender: "male", style: "Calm, storytelling" },
};

const DEFAULT_EDGE_VOICE = "en-US-AnaNeural";

// ─── ElevenLabs Voice Cloning ───────────────────────────────────────────────

/**
 * Turn an ElevenLabs /voices/add error into a short reason that can be shown
 * to the customer. ElevenLabs errors look like
 * {"detail":{"status":"voice_limit_exceeded","message":"..."}}.
 */
export function describeElevenLabsCloneError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data = error.response?.data as
      | {
          detail?: string | { status?: string; code?: string; message?: string };
          message?: string;
        }
      | undefined;
    const prefix = status ? `ElevenLabs HTTP ${status}` : "ElevenLabs";
    const detail = data?.detail;
    if (typeof detail === "string" && detail.trim()) {
      return `${prefix}: ${detail}`.replace(/\s+/g, " ").trim().slice(0, 200);
    }
    if (detail && typeof detail === "object") {
      const text = [detail.status || detail.code, detail.message].filter(Boolean).join(" - ");
      if (text) return `${prefix}: ${text}`.replace(/\s+/g, " ").trim().slice(0, 200);
    }
    if (data?.message) return `${prefix}: ${data.message}`.slice(0, 200);
    return `${prefix}: ${error.message}`.slice(0, 200);
  }
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

/**
 * Clone a voice using ElevenLabs Instant Voice Cloning.
 *
 * A voiceSampleKey is authoritative: bytes and MIME are read through the S3
 * SDK, and a read failure never falls back to an unsigned legacy URL. The URL
 * path remains solely for historical URL-only records.
 */
export async function cloneVoiceWithElevenLabs(
  voiceSampleUrl: string,
  voiceName: string = "Custom Voice",
  voiceSampleKey?: string
): Promise<string | null> {
  const apiKey = ELEVENLABS_API_KEY();
  if (!apiKey) {
    console.warn("[ElevenLabs] No API key configured, cannot clone voice");
    recordVoiceCloneFailure("ElevenLabs API key is not configured");
    return null;
  }

  try {
    console.log(`[ElevenLabs] Starting voice cloning for "${voiceName}"...`);

    let sampleBuffer: Buffer;
    let sampleMimeType: string;

    if (voiceSampleKey) {
      const storedSample = await storageReadBytes(voiceSampleKey);
      sampleBuffer = storedSample.data;
      sampleMimeType = storedSample.contentType || "audio/webm";
    } else {
      if (!voiceSampleUrl) {
        throw new Error("Voice sample URL is required when no canonical storage key exists");
      }
      const sampleResponse = await axios.get(voiceSampleUrl, {
        responseType: "arraybuffer",
        timeout: 30000,
      });
      sampleBuffer = Buffer.from(sampleResponse.data);
      sampleMimeType = String(sampleResponse.headers?.["content-type"] || "audio/webm");
    }

    console.log(`[ElevenLabs] Read voice sample (${sampleBuffer.length} bytes)`);

    // Raw browser recordings arrive quiet, stereo, and with MIME parameters
    // such as ";codecs=opus". Normalize to a clean, loudness-balanced mono MP3
    // so cloning receives audio ElevenLabs can reliably accept.
    const prepared = await prepareVoiceSampleForCloning(sampleBuffer, sampleMimeType);
    console.log(
      `[ElevenLabs] Prepared voice sample (${prepared.data.length} bytes, ${prepared.contentType})`
    );

    // Step 2: Upload to ElevenLabs for instant voice cloning
    const FormData = (await import("form-data")).default;
    const form = new FormData();
    form.append("name", `KidzRstarz-${voiceName}-${nanoid(6)}`);
    form.append("description", `Cloned voice for children's storybook narration - ${voiceName}`);
    form.append("files", prepared.data, {
      filename: prepared.filename,
      contentType: prepared.contentType,
    });

    const cloneResponse = await axios.post(
      `${ELEVENLABS_BASE_URL}/voices/add`,
      form,
      {
        headers: {
          "xi-api-key": apiKey,
          ...form.getHeaders(),
        },
        timeout: 60000,
      }
    );

    const voiceId = cloneResponse.data?.voice_id;
    if (!voiceId) {
      console.error("[ElevenLabs] Voice cloning response missing voice_id:", cloneResponse.data);
      recordVoiceCloneFailure("ElevenLabs response did not include a voice_id");
      return null;
    }

    console.log(`[ElevenLabs] Voice cloned successfully! Voice ID: ${voiceId}`);
    clearVoiceCloneFailure();
    return voiceId;
  } catch (error) {
    recordVoiceCloneFailure(describeElevenLabsCloneError(error));
    if (axios.isAxiosError(error)) {
      console.error(
        `[ElevenLabs] Voice cloning failed:`,
        error.response?.status,
        error.response?.data ? JSON.stringify(error.response.data).slice(0, 500) : error.message
      );
    } else {
      console.error(`[ElevenLabs] Voice cloning failed:`, error instanceof Error ? error.message : error);
    }
    return null;
  }
}

/**
 * Generate narration using ElevenLabs TTS with a specific voice ID.
 *
 * Personal (cloned) voices use Eleven v4, which reproduces the recorded voice
 * far more faithfully than the legacy multilingual model. If v4 is rejected
 * for that voice, the same cloned voice is retried once on the legacy model
 * with tuned settings — never a different voice.
 */
async function generateWithElevenLabs(
  text: string,
  voiceId: string,
  userId: number | null,
  orderId: number,
  options?: { personalVoice?: boolean }
): Promise<{ audioUrl: string; audioKey: string }> {
  const apiKey = ELEVENLABS_API_KEY();
  if (!apiKey) {
    throw new Error("ElevenLabs API key not configured");
  }

  const personalVoice = Boolean(options?.personalVoice);

  const synthesize = async (payload: Record<string, unknown>): Promise<Buffer> => {
    const response = await axios.post(
      `${ELEVENLABS_BASE_URL}/text-to-speech/${voiceId}`,
      payload,
      {
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        responseType: "arraybuffer",
        timeout: 60000,
      }
    );
    const audio = Buffer.from(response.data);
    if (audio.length === 0) {
      throw new Error("ElevenLabs returned empty audio");
    }
    return audio;
  };

  console.log(
    `[ElevenLabs] Generating TTS with voice ${voiceId} (${personalVoice ? PERSONAL_VOICE_MODEL : PERSONAL_VOICE_FALLBACK_MODEL}) for text (${text.length} chars)`
  );

  let audioBuffer: Buffer;
  if (personalVoice) {
    try {
      audioBuffer = await synthesize({
        text: `${PERSONAL_VOICE_DELIVERY_PREFIX}${text}`,
        model_id: PERSONAL_VOICE_MODEL,
        voice_settings: PERSONAL_VOICE_SETTINGS_V4,
      });
    } catch (v4Error) {
      console.warn(
        `[ElevenLabs] Eleven v4 narration failed for cloned voice, retrying with legacy model:`,
        v4Error instanceof Error ? v4Error.message : v4Error
      );
      audioBuffer = await synthesize({
        text,
        model_id: PERSONAL_VOICE_FALLBACK_MODEL,
        voice_settings: PERSONAL_VOICE_SETTINGS_V2,
      });
    }
  } else {
    audioBuffer = await synthesize({
      text,
      model_id: "eleven_multilingual_v2",
      voice_settings: {
        stability: 0.65,
        similarity_boost: 0.80,
        style: 0.35,
        use_speaker_boost: true,
      },
    });
  }

  // Upload to S3
  const ns = getStorageNamespace(userId, orderId);
  const fileKey = `${ns}/narration/${nanoid()}-elevenlabs-narration.mp3`;
  const { url: audioUrl } = await storagePut(fileKey, audioBuffer, "audio/mpeg");

  console.log(`[ElevenLabs] TTS generated successfully (${audioBuffer.length} bytes)`);

  return { audioUrl, audioKey: fileKey };
}

// ─── Edge TTS Fallback ──────────────────────────────────────────────────────

/**
 * Generate narration using Edge TTS (fallback when ElevenLabs is unavailable).
 */
async function generateWithEdgeTTS(
  text: string,
  userId: number | null,
  orderId: number,
  voice: string = DEFAULT_EDGE_VOICE
): Promise<{ audioUrl: string; audioKey: string }> {
  const rate = "-10%";
  const pitch = "+5Hz";

  console.log(`[EdgeTTS] Generating narration with voice ${voice} for text (${text.length} chars)`);

  const tts = new EdgeTTS(text, voice, { rate, pitch });
  const result = await tts.synthesize();

  if (!result.audio || result.audio.size === 0) {
    throw new Error("Edge TTS produced empty audio");
  }

  const audioBuffer = Buffer.from(await result.audio.arrayBuffer());

  const ns = getStorageNamespace(userId, orderId);
  const fileKey = `${ns}/narration/${nanoid()}-edge-narration.mp3`;
  const { url: audioUrl } = await storagePut(fileKey, audioBuffer, "audio/mpeg");

  console.log(`[EdgeTTS] Successfully generated narration (${audioBuffer.length} bytes)`);

  return { audioUrl, audioKey: fileKey };
}

// ─── Main Narration Function ────────────────────────────────────────────────

/**
 * Generate narration audio for a scene.
 * 
 * Priority:
 * 1. If elevenlabsVoiceId is provided (cloned voice), use ElevenLabs TTS with that voice
 * 2. If ElevenLabs API key exists but no cloned voice, use ElevenLabs default voice
 * 3. Fall back to Edge TTS with a cheerful voice
 *
 * requireCustomVoice is for explicit customer-recording recovery only. It
 * never substitutes a stock ElevenLabs or Edge voice when cloning/configuration
 * is unavailable or the custom voice request fails.
 */
export async function generateNarration(
  text: string,
  userId: number | null,
  orderId: number,
  options?: {
    elevenlabsVoiceId?: string;
    edgeVoice?: string;
    requireCustomVoice?: boolean;
    stockRecipe?: StockNarratorRecipe;
  }
): Promise<{ audioUrl: string; audioKey: string }> {
  const apiKey = ELEVENLABS_API_KEY();

  if (options?.requireCustomVoice) {
    if (!apiKey || !options.elevenlabsVoiceId) {
      throw new Error("Custom voice narration is unavailable");
    }

    try {
      return await generateWithElevenLabs(text, options.elevenlabsVoiceId, userId, orderId, {
        personalVoice: true,
      });
    } catch {
      // Keep this error safe: callers should not expose provider payloads, and
      // strict recovery must never silently fall back to a stock/Edge voice.
      console.warn("[TTS] Custom voice narration failed");
      throw new Error("Custom voice narration failed");
    }
  }

  if (options?.stockRecipe) {
    try {
      const audio = await synthesizeStockNarrator(text, options.stockRecipe);
      const ns = getStorageNamespace(userId, orderId);
      const fileKey = `${ns}/narration/${nanoid()}-stock-narration.mp3`;
      const { url: audioUrl } = await storagePut(fileKey, audio, "audio/mpeg");
      return { audioUrl, audioKey: fileKey };
    } catch {
      throw new Error("Selected stock narrator could not be generated. Please try again.");
    }
  }

  // Priority 1: Use ElevenLabs with cloned voice
  if (options?.elevenlabsVoiceId && apiKey) {
    try {
      return await generateWithElevenLabs(text, options.elevenlabsVoiceId, userId, orderId, {
        personalVoice: true,
      });
    } catch (error) {
      console.warn(`[TTS] ElevenLabs cloned voice failed, trying default:`, error instanceof Error ? error.message : error);
    }
  }

  // Priority 2: Use ElevenLabs with default voice
  if (apiKey) {
    try {
      return await generateWithElevenLabs(text, ELEVENLABS_DEFAULT_VOICE_ID, userId, orderId);
    } catch (error) {
      console.warn(`[TTS] ElevenLabs default voice failed, falling back to Edge TTS:`, error instanceof Error ? error.message : error);
    }
  }

  // Priority 3: Fall back to Edge TTS
  return await generateWithEdgeTTS(text, userId, orderId, options?.edgeVoice || DEFAULT_EDGE_VOICE);
}

/**
 * Delete a cloned voice from ElevenLabs (cleanup).
 */
export async function deleteElevenLabsVoice(voiceId: string): Promise<boolean> {
  const apiKey = ELEVENLABS_API_KEY();
  if (!apiKey) return false;

  try {
    await axios.delete(`${ELEVENLABS_BASE_URL}/voices/${voiceId}`, {
      headers: { "xi-api-key": apiKey },
      timeout: 15000,
    });
    console.log(`[ElevenLabs] Voice ${voiceId} deleted`);
    return true;
  } catch (error) {
    console.warn(`[ElevenLabs] Failed to delete voice ${voiceId}:`, error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * Get list of available voices for the frontend to display.
 */
export function getAvailableVoices() {
  return Object.entries(CHILDREN_STORY_VOICES).map(([id, info]) => ({
    id,
    ...info,
  }));
}
