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
  // "robot" and "bedtime" are stable internal slot ids: Beep and Luna used to
  // fill them. In December 2026 both slots were re-voiced with two younger,
  // cheerful female storytellers (Poppy and Daisy). Saved orders keep their
  // frozen recipes and names, so the ids themselves must not change.
  {
    id: "robot",
    name: "Poppy",
    label: "Cheerful Storyteller",
    description: "A giggly, girly young voice full of bright, cheeky sparkle.",
    samplePath: "/audio/narrators/poppy-cheerful-v2.mp3",
  },
  {
    id: "bedtime",
    name: "Daisy",
    label: "Sweet Storyteller",
    description: "A warm, friendly young voice, like a big sister reading aloud.",
    samplePath: "/audio/narrators/daisy-sweet-v2.mp3",
  },
] as const;
