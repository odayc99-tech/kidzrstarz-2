export const NARRATOR_AUDITION_MODEL = "eleven_multilingual_v2";

export const NARRATOR_AUDITION_SETTINGS = {
  stability: 0.55,
  similarity_boost: 0.8,
  style: 0,
  speed: 0.95,
  use_speaker_boost: true,
} as const;

export const NARRATOR_AUDITION_TEXT =
  "Mia found a tiny door at the bottom of a tree. Tap, tap, tap! A little fox peeked out. \"The moon has lost its sparkle,\" he said. Mia smiled and took a brave step onto the glowing path. Together, they would bring the sparkle back—one kind little adventure at a time.";

export const NARRATOR_AUDITION_PRESETS = [
  {
    id: "playful",
    name: "Jade",
    label: "Playful storyteller",
    description: "Upbeat and natural; a candidate for lively adventures.",
    voiceId: "g7LVvkPWALzPxOQbF6OE",
  },
  {
    id: "warm",
    name: "Elowen",
    label: "Upbeat storyteller",
    description: "Bright, young and lively; now narrating as Poppy.",
    voiceId: "dvbL7qkNGZY1IqPGZAjM",
  },
  {
    id: "bedtime",
    name: "Maisie",
    label: "Friendly storyteller",
    description: "Warm, young and friendly; now narrating as Daisy.",
    voiceId: "QtY3JBOUKEB5xzrRfOKc",
  },
] as const;

export type NarratorAuditionId = (typeof NARRATOR_AUDITION_PRESETS)[number]["id"];

export interface NarratorAuditionResult {
  id: NarratorAuditionId;
  name: string;
  label: string;
  url: string;
  fromCache: boolean;
  modelId: typeof NARRATOR_AUDITION_MODEL;
}

export const DEFAULT_VOICE_RETIREMENT_DATE = "December 31, 2026";
