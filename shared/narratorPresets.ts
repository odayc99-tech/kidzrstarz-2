export const NARRATOR_PRESET_IDS = ["playful", "robot", "bedtime"] as const;

export type NarratorPresetId = (typeof NARRATOR_PRESET_IDS)[number];
export type NarratorSelectionId = NarratorPresetId | "personal";

/** Public discovery only: provider voices and frozen recipes stay server-side. */
export interface NarratorChoice {
  id: NarratorPresetId;
  name: string;
  label: string;
  description: string;
  samplePath: string;
}

export const NARRATOR_CHOICES: readonly NarratorChoice[] = [
  {
    id: "playful",
    name: "Bubbles",
    label: "Playful Storyteller",
    description: "A sweet, bubbly storyteller with playful, animated delivery.",
    samplePath: "/audio/narrators/bubbles-animated-v4.mp3",
  },
  {
    id: "robot",
    name: "Beep",
    label: "Friendly Robot",
    description: "A clear, friendly voice with a gentle robot shimmer.",
    samplePath: "/audio/narrators/robot-v1.mp3",
  },
  {
    id: "bedtime",
    name: "Luna",
    label: "Cozy Narrator",
    description: "A warm, gentle storyteller for cozy magical moments.",
    samplePath: "/audio/narrators/bedtime-v1.mp3",
  },
] as const;
