import { beforeEach, describe, expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";

const mocks = vi.hoisted(() => ({ execFile: vi.fn() }));

vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));

import {
  VOICE_SAMPLE_NORMALIZE_FILTER,
  baseAudioMimeType,
  extensionForVoiceMimeType,
  prepareVoiceSampleForCloning,
} from "./voiceSample";

describe("voice sample preparation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("strips codec parameters from recorded MIME types and falls back to audio/webm", () => {
    expect(baseAudioMimeType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseAudioMimeType(" AUDIO/WAV ; charset=x ")).toBe("audio/wav");
    expect(baseAudioMimeType("application/octet-stream")).toBe("audio/webm");
    expect(baseAudioMimeType(undefined)).toBe("audio/webm");
    expect(extensionForVoiceMimeType("audio/webm;codecs=opus")).toBe("webm");
    expect(extensionForVoiceMimeType("audio/mpeg")).toBe("mp3");
    expect(extensionForVoiceMimeType("audio/wav")).toBe("wav");
    expect(extensionForVoiceMimeType("audio/mp4")).toBe("m4a");
  });

  it("normalizes a raw recording to a mono 44.1 kHz loudness-balanced mp3 before cloning", async () => {
    mocks.execFile.mockImplementation((_file: string, args: string[], _options: unknown, callback: Function) => {
      // ffmpeg's final argument is the output path: write the "encoded" result there.
      writeFile(args[args.length - 1], Buffer.from("normalized-mp3")).then(() => callback(null, "", ""));
    });

    const prepared = await prepareVoiceSampleForCloning(Buffer.from("raw-webm"), "audio/webm;codecs=opus");

    expect(prepared).toEqual({
      data: Buffer.from("normalized-mp3"),
      filename: "voice-sample.mp3",
      contentType: "audio/mpeg",
    });
    expect(mocks.execFile).toHaveBeenCalledTimes(1);
    const [file, args, options] = mocks.execFile.mock.calls[0];
    expect(file).toBe("ffmpeg");
    expect(args).toEqual(expect.arrayContaining([
      "-af", VOICE_SAMPLE_NORMALIZE_FILTER,
      "-codec:a", "libmp3lame",
      "-ar", "44100",
      "-ac", "1",
    ]));
    expect(args[args.indexOf("-i") + 1]).toMatch(/source\.webm$/);
    expect(args[args.length - 1]).toMatch(/voice-sample\.mp3$/);
    expect(options).toEqual(expect.objectContaining({ timeout: 60_000 }));
  });

  it("falls back to the original bytes with a clean MIME type when ffmpeg cannot decode the sample", async () => {
    mocks.execFile.mockImplementation((_file: string, _args: string[], _options: unknown, callback: Function) => {
      callback(new Error("Invalid data found when processing input"));
    });

    const prepared = await prepareVoiceSampleForCloning(Buffer.from("not-audio"), "audio/webm;codecs=opus");

    expect(prepared).toEqual({
      data: Buffer.from("not-audio"),
      filename: "voice-sample.webm",
      contentType: "audio/webm",
    });
  });

  it("falls back when ffmpeg produces no output", async () => {
    mocks.execFile.mockImplementation((_file: string, args: string[], _options: unknown, callback: Function) => {
      writeFile(args[args.length - 1], Buffer.alloc(0)).then(() => callback(null, "", ""));
    });

    const prepared = await prepareVoiceSampleForCloning(Buffer.from("quiet"), "audio/ogg");

    expect(prepared).toEqual({
      data: Buffer.from("quiet"),
      filename: "voice-sample.ogg",
      contentType: "audio/ogg",
    });
  });
});
