import type { ThemeDefinition } from "./experienceCatalog";

/** Owner-editable starters, never published or persisted simply by importing them. */
export const THEME_TEMPLATES: ThemeDefinition[] = [
  {
    id: "santa-sleigh",
    title: "Santa's Missing Sleigh",
    description:
      "Follow sparkling clues with Santa and a friendly reindeer to bring a little holiday kindness home.",
    category: "holidays",
    icon: "gift",
    color: "red",
    imagePath:
      "/images/themes/santa-sleigh.webp",
    storySetting:
      "An original Christmas adventure for ages 4-8 in a cozy snowy village. Santa's sleigh has wandered into a twinkling meadow, not a dangerous place. The child helps a friendly reindeer follow ribbon clues and discovers that sharing and teamwork make the sleigh sparkle again. Invite the listener to say a kind magic word or spot a hidden star. All travel is imaginary and safely guided by Santa; no climbing, roads, strangers, or risky tasks. End with everyone sharing a warm celebration, with no promises about real gifts.",
    storyTone:
      "Warm, upbeat, gently magical, and interactive for ages 4-8. Celebrate kindness and teamwork. Use simple words, reassuring surprises, and a joyful ending; no peril, shame, or instructions for unsafe real-world actions.",
    defaultMusicId: "festive-sparkle",
    featured: false,
    sortOrder: 0,
    published: false,
  },
  {
    id: "friendly-pumpkin",
    title: "The Friendly Pumpkin Adventure",
    description:
      "Meet a cheerful pumpkin, find a hidden star, and make a harvest celebration brighter for everyone.",
    category: "holidays",
    icon: "pumpkin",
    color: "amber",
    imagePath:
      "/images/themes/friendly-pumpkin.webp",
    storySetting:
      "An original, friendly Halloween and harvest adventure for ages 4-8 in a sunny pumpkin patch. A smiling pumpkin needs help arranging a welcoming lantern picnic for woodland friends. The child follows colorful leaf clues, includes a shy little hedgehog, and discovers a hidden star among the decorations. Invite the listener to spot the star or say a kind magic word. Keep the celebration cozy: no frightening creatures, ghosts, threats, darkness scares, or jump scares. Lanterns are pretend glowing decorations, never real flames; no carving, sharp tools, or going anywhere alone. End with friendship and a happy harvest dance.",
    storyTone:
      "Cheerful, silly, cozy, and welcoming for ages 4-8. Halloween without scares: no frightening suspense or threats. Encourage inclusion, kindness, and playful listener participation, with simple language and a reassuring happy ending.",
    defaultMusicId: "playful-adventure",
    featured: false,
    sortOrder: 1,
    published: false,
  },
  {
    id: "winter-rescue",
    title: "Winter Wonderland Rescue",
    description:
      "Help a little snow friend find its sparkling star and bring a winter wonderland together.",
    category: "holidays",
    icon: "snowflake",
    color: "cyan",
    imagePath:
      "/images/themes/winter-rescue.webp",
    storySetting:
      "An original winter adventure for ages 4-8 in a soft, sparkling snow garden. A little snow friend has misplaced the star for the village's winter celebration. This rescue is about finding a decoration, not saving anyone from danger. With a friendly grown-up guide, the child follows mitten-shaped clues, asks woodland friends for help, and shares a spare scarf. Invite the listener to spot a hidden star or say a gentle magic word. All snowy exploration is imaginary, warm, and safe; no ice crossings, storms, climbing, getting lost, or risky real-world actions. End with the star found and a cozy community celebration.",
    storyTone:
      "Gentle wonder, upbeat teamwork, and cozy humor for ages 4-8. Keep everyone safe and reassured. Use simple language, optional imaginative listener participation, and a happy ending celebrating kindness; no fear or dangerous tasks.",
    defaultMusicId: "festive-sparkle",
    featured: false,
    sortOrder: 2,
    published: false,
  },
  {
    id: "birthday-blastoff",
    title: "Birthday Blastoff",
    description:
      "Hop aboard a pretend party rocket for a galaxy of friendship, birthday wishes, and sparkling surprises.",
    category: "birthdays",
    icon: "rocket",
    color: "pink",
    imagePath:
      "/images/themes/birthday-blastoff.webp",
    storySetting:
      "An original birthday space adventure for ages 4-8. A pretend party rocket carries the child and friendly star pals to a confetti planet, where everyone is invited to a joyful birthday picnic. The child helps a shy moon friend join in, shares star-shaped decorations, and discovers that the best birthday wish is friendship. Invite the listener to say a kind magic word or spot a hidden star. The rocket and space travel are entirely make-believe and safely guided; no real launches, machinery, fire, or risky tasks. Do not assume the child's exact age or promise real presents. End with a welcoming birthday cheer for the child.",
    storyTone:
      "Bouncy, bright, inclusive birthday joy for ages 4-8. Celebrate kindness rather than gifts or competition. Use simple words, gentle silly surprises, optional listener participation, and a warm happy ending; no danger or unsafe actions.",
    defaultMusicId: "birthday-bounce",
    featured: false,
    sortOrder: 3,
    published: false,
  },
];

function stableSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "new-theme"
  );
}

function uniqueId(base: string, themes: readonly ThemeDefinition[]): string {
  const ids = new Set(themes.map(theme => theme.id));
  const slug = stableSlug(base);
  const first = slug.slice(0, 64).replace(/-+$/g, "");
  if (!ids.has(first)) return first;
  for (let index = 2; ; index += 1) {
    const suffix = `-${index}`;
    const candidate = `${slug.slice(0, 64 - suffix.length).replace(/-+$/g, "")}${suffix}`;
    if (!ids.has(candidate)) return candidate;
  }
}

function uniqueSortOrder(themes: readonly ThemeDefinition[]): number {
  const occupied = new Set(themes.map(theme => theme.sortOrder));
  const next = Math.max(-1, ...Array.from(occupied)) + 1;
  if (next <= 9_999) return next;
  // Preserve all existing orders even when the highest valid slot is occupied.
  for (let order = 0; order <= 9_999; order += 1) {
    if (!occupied.has(order)) return order;
  }
  throw new Error("The theme catalog has no unused sort-order slots.");
}

/** Creates an unsaved hidden draft, retaining artwork, music and private prompts. */
export function createThemeFromTemplate(
  template: ThemeDefinition,
  catalogThemes: readonly ThemeDefinition[]
): ThemeDefinition {
  return {
    ...template,
    id: uniqueId(template.id, catalogThemes),
    sortOrder: uniqueSortOrder(catalogThemes),
    published: false,
  };
}

/** Duplicates without mutating the source or ever reusing an existing stable ID. */
export function duplicateThemeDefinition(
  theme: ThemeDefinition,
  catalogThemes: readonly ThemeDefinition[]
): ThemeDefinition {
  const copySuffix = " (copy)";
  // Reserve room for "-copy" even when a source ID is already 64 characters.
  const copyId = `${stableSlug(theme.id).slice(0, 59).replace(/-+$/g, "")}-copy`;
  return {
    ...theme,
    id: uniqueId(copyId, catalogThemes),
    title: `${theme.title.slice(0, 100 - copySuffix.length)}${copySuffix}`,
    sortOrder: uniqueSortOrder(catalogThemes),
    published: false,
  };
}
