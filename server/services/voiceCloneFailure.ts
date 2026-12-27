/**
 * Voice-cloning failure details.
 *
 * ElevenLabs rejects instant voice cloning for reasons the customer can act
 * on (voice-slot limit reached, out of credits, ...). Those details used to
 * exist only in server logs, so the storybook page could only show a generic
 * message. The last failure is recorded here and attached to the order's
 * error message by the video job.
 */

let lastFailure: string | null = null;

export class VoiceCloneFailure extends Error {
  readonly detail: string | null;

  constructor(detail: string | null = null) {
    super(
      `Recorded voice cloning failed${detail ? `: ${detail}` : ""}. Check ElevenLabs capacity and try again.`
    );
    this.name = "VoiceCloneFailure";
    this.detail = detail;
  }
}

export function recordVoiceCloneFailure(detail: string | null): void {
  lastFailure = detail ? detail.slice(0, 240) : null;
}

export function clearVoiceCloneFailure(): void {
  lastFailure = null;
}

export function getLastVoiceCloneFailure(): string | null {
  return lastFailure;
}
