/**
 * Fictional public sample artwork for theme selection and the homepage gallery.
 * Keep the returned managed addresses verbatim; never use private order media.
 * Catalog-provided artwork remains authoritative in the theme picker.
 */
export const THEME_ARTWORK = {
  adventure: "/images/themes/adventure.webp",
  fairytale: "/images/themes/fairytale.webp",
  space: "/images/themes/space.webp",
  underwater: "/images/themes/underwater.webp",
  superhero: "/images/themes/superhero.webp",
  dinosaur: "/images/themes/dinosaur.webp",
  pirate: "/images/themes/pirate.webp",
  enchantedForest: "/images/themes/enchanted-forest.webp",
} as const;

/** Already-bundled fictional demo poster: a final, independent fallback. */
export const THEME_ARTWORK_FALLBACK = "/media/demo/star-rescue-poster.webp";
