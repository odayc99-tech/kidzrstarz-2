import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  storageReadBytes: vi.fn(),
  storagePut: vi.fn(),
  axiosGet: vi.fn(),
  axiosPost: vi.fn(),
  axiosDelete: vi.fn(),
  axiosIsAxiosError: vi.fn(),
  formAppend: vi.fn(),
  formHeaders: vi.fn(),
  nanoid: vi.fn(),
}));

vi.mock("../storage", () => ({
  storageReadBytes: mocks.storageReadBytes,
  storagePut: mocks.storagePut,
}));
vi.mock("axios", () => ({
  default: {
    get: mocks.axiosGet,
    post: mocks.axiosPost,
    delete: mocks.axiosDelete,
    isAxiosError: mocks.axiosIsAxiosError,
  },
}));
vi.mock("form-data", () => ({
  default: class MockFormData {
    append(...args: unknown[]) {
      mocks.formAppend(...args);
    }

    getHeaders() {
      return mocks.formHeaders();
    }
  },
}));
vi.mock("nanoid", () => ({ nanoid: mocks.nanoid }));
vi.mock("edge-tts-universal", () => ({ EdgeTTS: class {} }));
vi.mock("./storageNamespace", () => ({ getStorageNamespace: vi.fn(() => "orders/22") }));
vi.mock("./voiceSample", async importOriginal => {
  const actual = await importOriginal<typeof import("./voiceSample")>();
  return {
    ...actual,
    prepareVoiceSampleForCloning: vi.fn(async (data: Buffer, mimeType: string | null | undefined) => ({
      data,
      filename: `voice-sample.${actual.extensionForVoiceMimeType(mimeType)}`,
      contentType: actual.baseAudioMimeType(mimeType),
    })),
  };
});

import {
  cloneVoiceWithElevenLabs,
  describeElevenLabsCloneError,
  generateNarration,
} from "./ttsService";
import { prepareVoiceSampleForCloning } from "./voiceSample";
import { clearVoiceCloneFailure, getLastVoiceCloneFailure } from "./voiceCloneFailure";

describe("ttsService paid private-S3 voice repair", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearVoiceCloneFailure();
    vi.stubEnv("ELEVENLABS_API_KEY", "offline-test-key");
    mocks.nanoid.mockReturnValue("abc123");
    mocks.formHeaders.mockReturnValue({ "content-type": "multipart/form-data; boundary=test" });
    mocks.axiosIsAxiosError.mockReturnValue(false);
    mocks.axiosPost.mockResolvedValue({ data: { voice_id: "cloned-private-voice" } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uploads SDK-read private sample bytes with their stored MIME type and never fetches its legacy URL", async () => {
    mocks.storageReadBytes.mockResolvedValue({
      key: "orders/22/voice/private.wav",
      data: Buffer.from("private-voice"),
      contentType: "audio/wav",
    });

    const voiceId = await cloneVoiceWithElevenLabs(
      "https://unsigned.invalid/private.wav",
      "Ari",
      "orders/22/voice/private.wav"
    );

    expect(voiceId).toBe("cloned-private-voice");
    expect(mocks.storageReadBytes).toHaveBeenCalledWith("orders/22/voice/private.wav");
    expect(mocks.axiosGet).not.toHaveBeenCalled();
    expect(mocks.formAppend).toHaveBeenCalledWith(
      "files",
      Buffer.from("private-voice"),
      { filename: "voice-sample.wav", contentType: "audio/wav" }
    );
    expect(mocks.axiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/voices/add"),
      expect.anything(),
      expect.objectContaining({ headers: expect.objectContaining({ "xi-api-key": "offline-test-key" }) })
    );
  });

  it("returns the existing null/fallback signal without URL access when a canonical sample key cannot be read", async () => {
    mocks.storageReadBytes.mockRejectedValue(new Error("AccessDenied"));

    const voiceId = await cloneVoiceWithElevenLabs(
      "https://unsigned.invalid/private.webm",
      "Ari",
      "orders/22/voice/private.webm"
    );

    expect(voiceId).toBeNull();
    expect(mocks.axiosGet).not.toHaveBeenCalled();
    expect(mocks.axiosPost).not.toHaveBeenCalled();
  });

  it("retains URL download compatibility only when no canonical sample key exists", async () => {
    mocks.axiosGet.mockResolvedValue({
      data: Buffer.from("legacy-voice"),
      headers: { "content-type": "audio/ogg" },
    });

    const voiceId = await cloneVoiceWithElevenLabs(
      "https://legacy.invalid/voice.ogg",
      "Ari"
    );

    expect(voiceId).toBe("cloned-private-voice");
    expect(mocks.storageReadBytes).not.toHaveBeenCalled();
    expect(mocks.axiosGet).toHaveBeenCalledWith("https://legacy.invalid/voice.ogg", {
      responseType: "arraybuffer",
      timeout: 30000,
    });
    expect(mocks.formAppend).toHaveBeenCalledWith(
      "files",
      Buffer.from("legacy-voice"),
      { filename: "voice-sample.ogg", contentType: "audio/ogg" }
    );
  });

  it("uploads the prepared, loudness-normalized sample instead of the raw recording", async () => {
    mocks.storageReadBytes.mockResolvedValue({
      key: "orders/22/voice/raw.webm",
      data: Buffer.from("raw-quiet-recording"),
      contentType: "audio/webm;codecs=opus",
    });
    vi.mocked(prepareVoiceSampleForCloning).mockResolvedValueOnce({
      data: Buffer.from("normalized-mp3"),
      filename: "voice-sample.mp3",
      contentType: "audio/mpeg",
    });

    const voiceId = await cloneVoiceWithElevenLabs(
      "https://unsigned.invalid/raw.webm",
      "Ari",
      "orders/22/voice/raw.webm"
    );

    expect(voiceId).toBe("cloned-private-voice");
    expect(prepareVoiceSampleForCloning).toHaveBeenCalledWith(
      Buffer.from("raw-quiet-recording"),
      "audio/webm;codecs=opus"
    );
    expect(mocks.formAppend).toHaveBeenCalledWith(
      "files",
      Buffer.from("normalized-mp3"),
      { filename: "voice-sample.mp3", contentType: "audio/mpeg" }
    );
  });

  it("records the ElevenLabs rejection reason when cloning fails and clears it after a later success", async () => {
    mocks.storageReadBytes.mockResolvedValue({
      key: "orders/22/voice/raw.webm",
      data: Buffer.from("raw-quiet-recording"),
      contentType: "audio/webm",
    });
    mocks.axiosIsAxiosError.mockImplementation(
      (error: unknown) => Boolean((error as { isAxiosError?: boolean } | null)?.isAxiosError)
    );
    mocks.axiosPost.mockRejectedValueOnce(
      Object.assign(new Error("Request failed with status code 422"), {
        isAxiosError: true,
        response: {
          status: 422,
          data: {
            detail: {
              status: "voice_limit_exceeded",
              message: "You have reached your maximum number of custom voices.",
            },
          },
        },
      })
    );

    const failed = await cloneVoiceWithElevenLabs("", "Ari", "orders/22/voice/raw.webm");

    expect(failed).toBeNull();
    expect(getLastVoiceCloneFailure()).toBe(
      "ElevenLabs HTTP 422: voice_limit_exceeded - You have reached your maximum number of custom voices."
    );

    mocks.axiosPost.mockResolvedValueOnce({ data: { voice_id: "cloned-again" } });
    const cloned = await cloneVoiceWithElevenLabs("", "Ari", "orders/22/voice/raw.webm");

    expect(cloned).toBe("cloned-again");
    expect(getLastVoiceCloneFailure()).toBeNull();
  });

  it("formats ElevenLabs error payloads into a short reason for the order message", () => {
    mocks.axiosIsAxiosError.mockImplementation(
      (error: unknown) => Boolean((error as { isAxiosError?: boolean } | null)?.isAxiosError)
    );

    expect(
      describeElevenLabsCloneError({
        isAxiosError: true,
        message: "Request failed with status code 401",
        response: {
          status: 401,
          data: { detail: { status: "quota_exceeded", message: "This request exceeds your quota." } },
        },
      })
    ).toBe("ElevenLabs HTTP 401: quota_exceeded - This request exceeds your quota.");

    expect(
      describeElevenLabsCloneError({
        isAxiosError: true,
        message: "Request failed with status code 422",
        response: { status: 422, data: { detail: "Invalid audio file" } },
      })
    ).toBe("ElevenLabs HTTP 422: Invalid audio file");

    expect(describeElevenLabsCloneError(new Error("socket hang up"))).toBe("socket hang up");
  });

  it("requires a configured cloned voice in strict custom-voice mode and never reaches fallback providers", async () => {
    await expect(generateNarration("A gentle hello.", 7, 22, {
      requireCustomVoice: true,
    })).rejects.toThrow("Custom voice narration is unavailable");

    expect(mocks.axiosPost).not.toHaveBeenCalled();
    expect(mocks.storagePut).not.toHaveBeenCalled();
  });

  it("retries the same custom voice on the legacy model, then fails without a stock or Edge voice", async () => {
    mocks.axiosPost.mockRejectedValue(new Error("quota exhausted"));

    await expect(generateNarration("A gentle hello.", 7, 22, {
      elevenlabsVoiceId: "saved-custom-voice",
      requireCustomVoice: true,
    })).rejects.toThrow("Custom voice narration failed");

    expect(mocks.axiosPost).toHaveBeenCalledTimes(2);
    expect(mocks.axiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/text-to-speech/saved-custom-voice"),
      expect.anything(),
      expect.anything()
    );
    expect(mocks.axiosPost.mock.calls[0][1]).toEqual({
      text: "[warm, playful storytelling] A gentle hello.",
      model_id: "eleven_v4",
      voice_settings: { stability: 0.46, similarity_boost: 0.75 },
    });
    expect(mocks.axiosPost.mock.calls[1][1]).toEqual({
      text: "A gentle hello.",
      model_id: "eleven_multilingual_v2",
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.8,
        style: 0.15,
        speed: 1.06,
        use_speaker_boost: true,
      },
    });
    expect(mocks.storagePut).not.toHaveBeenCalled();
  });

  it("uses only the supplied custom ElevenLabs voice when strict narration succeeds", async () => {
    mocks.axiosPost.mockResolvedValue({ data: Buffer.from("strict-custom-audio") });
    mocks.storagePut.mockResolvedValue({
      key: "orders/22/narration/custom.mp3",
      url: "https://metadata.invalid/custom.mp3",
    });

    await expect(generateNarration("A gentle hello.", 7, 22, {
      elevenlabsVoiceId: "saved-custom-voice",
      requireCustomVoice: true,
    })).resolves.toEqual({
      audioKey: "orders/22/narration/abc123-elevenlabs-narration.mp3",
      audioUrl: "https://metadata.invalid/custom.mp3",
    });

    expect(mocks.axiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/text-to-speech/saved-custom-voice"),
      {
        text: "[warm, playful storytelling] A gentle hello.",
        model_id: "eleven_v4",
        voice_settings: { stability: 0.46, similarity_boost: 0.75 },
      },
      expect.anything()
    );
  });
});
