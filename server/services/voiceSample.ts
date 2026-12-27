import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const runFile = promisify(execFile);

/**
 * Loudness normalization applied to recorded voice samples before they are
 * sent to ElevenLabs Instant Voice Cloning.
 *
 * The recorder keeps the microphone signal raw (no browser auto gain), so a
 * typical sample arrives 15–25 dB quieter than normal speech. ElevenLabs
 * rejects or badly clones samples that quiet. `loudnorm` brings speech to a
 * normal speaking level; the limiter keeps MP3 transcoding overshoot below
 * full scale.
 */
export const VOICE_SAMPLE_NORMALIZE_FILTER =
  "loudnorm=I=-16:TP=-2:LRA=11,alimiter=limit=0.8:level=false";

/**
 * Strip MIME parameters such as `;codecs=opus` and fall back to `audio/webm`
 * for anything that is not an audio type. ElevenLabs and S3 metadata both
 * expect a plain `audio/<format>` value.
 */
export function baseAudioMimeType(mimeType: string | null | undefined): string {
  const base = String(mimeType ?? "").split(";")[0].trim().toLowerCase();
  return base.startsWith("audio/") ? base : "audio/webm";
}

export function extensionForVoiceMimeType(mimeType: string | null | undefined): string {
  const base = baseAudioMimeType(mimeType);
  if (base.includes("mpeg") || base.includes("mp3")) return "mp3";
  if (base.includes("wav")) return "wav";
  if (base.includes("ogg")) return "ogg";
  if (base.includes("mp4") || base.includes("m4a")) return "m4a";
  return "webm";
}

export interface PreparedVoiceSample {
  data: Buffer;
  filename: string;
  contentType: string;
}

/**
 * Prepare a stored recording for voice cloning: a clean mono 44.1 kHz MP3 at
 * a normal speaking level, regardless of how quiet, stereo, or parameterized
 * the original browser recording was. If ffmpeg cannot decode the sample the
 * original bytes are uploaded with a normalized MIME type, so cloning still
 * gets a chance instead of failing on the format.
 */
export async function prepareVoiceSampleForCloning(
  data: Buffer,
  mimeType: string | null | undefined
): Promise<PreparedVoiceSample> {
  const baseType = baseAudioMimeType(mimeType);
  const fallback: PreparedVoiceSample = {
    data,
    filename: `voice-sample.${extensionForVoiceMimeType(baseType)}`,
    contentType: baseType,
  };
  if (data.length === 0) return fallback;

  const directory = await mkdtemp(path.join(os.tmpdir(), "kidzr-voice-sample-"));
  try {
    const source = path.join(directory, `source.${extensionForVoiceMimeType(baseType)}`);
    const target = path.join(directory, "voice-sample.mp3");
    await writeFile(source, data);
    await runFile(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", source,
        "-vn",
        "-af", VOICE_SAMPLE_NORMALIZE_FILTER,
        "-map_metadata", "-1",
        "-codec:a", "libmp3lame",
        "-b:a", "128k",
        "-ar", "44100",
        "-ac", "1",
        target,
      ],
      { timeout: 60_000, maxBuffer: 1024 * 1024 }
    );
    const normalized = await readFile(target);
    if (normalized.length === 0) throw new Error("ffmpeg returned empty audio");
    return {
      data: normalized,
      filename: "voice-sample.mp3",
      contentType: "audio/mpeg",
    };
  } catch (error) {
    console.warn(
      "[VoiceSample] Could not normalize the recording; uploading the original sample:",
      error instanceof Error ? error.message : error
    );
    return fallback;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
