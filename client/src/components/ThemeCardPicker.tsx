import { useId, useState } from "react";
import { Check, Sparkles } from "lucide-react";
import type { PublicTheme } from "@shared/experienceCatalog";
import { THEME_ARTWORK, THEME_ARTWORK_FALLBACK } from "@shared/themeArtwork";

export type ThemeCardPickerProps = {
  themes: PublicTheme[];
  selectedThemeId: string;
  onChange: (theme: PublicTheme) => void;
};

type ThemeGroup = "adventures" | "holidays" | "birthdays";
type ThemeFilter = "all" | ThemeGroup;

const FILTERS: ReadonlyArray<{ id: ThemeFilter; label: string }> = [
  { id: "all", label: "All Adventures" },
  { id: "adventures", label: "Adventures" },
  { id: "holidays", label: "Holidays" },
  { id: "birthdays", label: "Birthdays" },
];

/** Legacy and custom categories always remain discoverable under Adventures. */
export function themeGroup(category: string): ThemeGroup {
  const normalized = category.trim().toLowerCase();
  if (normalized === "holidays" || normalized === "holiday") return "holidays";
  if (normalized === "birthdays" || normalized === "birthday")
    return "birthdays";
  return "adventures";
}

export function themesForFilter(
  themes: PublicTheme[],
  filter: ThemeFilter
): PublicTheme[] {
  // Public discovery is already filtered by the server; do not require published
  // to be present or impose a hard-coded list of theme IDs on older catalogs.
  return themes.filter(
    theme => filter === "all" || themeGroup(theme.category) === filter
  );
}

type ThemeArtSource = Pick<PublicTheme, "id" | "icon"> & { imagePath?: string };

function defaultArtFor(theme: ThemeArtSource): string {
  const classic = Object.prototype.hasOwnProperty.call(THEME_ARTWORK, theme.id)
    ? THEME_ARTWORK[theme.id as keyof typeof THEME_ARTWORK]
    : undefined;
  if (classic) return classic;
  switch (theme.icon) {
    case "rocket":
      return THEME_ARTWORK.space;
    case "crown":
    case "snowflake":
      return THEME_ARTWORK.fairytale;
    case "fish":
      return THEME_ARTWORK.underwater;
    case "anchor":
      return THEME_ARTWORK.pirate;
    case "bone":
      return THEME_ARTWORK.dinosaur;
    case "shield":
      return THEME_ARTWORK.superhero;
    case "tree":
      return THEME_ARTWORK.enchantedForest;
    default:
      return THEME_ARTWORK.adventure;
  }
}

export function themeIllustrationPath(theme: ThemeArtSource): string {
  return theme.imagePath || defaultArtFor(theme);
}

/** Decorative illustration: the adjacent title provides the accessible name. */
export function ThemeIllustration({
  theme,
  className = "",
}: {
  theme: ThemeArtSource;
  className?: string;
}) {
  const preferred = themeIllustrationPath(theme);
  const candidates = Array.from(new Set([preferred, defaultArtFor(theme), THEME_ARTWORK_FALLBACK]));
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const src = candidates.find(candidate => !failedSources.includes(candidate));
  if (!src) {
    return (
      <span
        aria-hidden="true"
        className={`flex items-center justify-center bg-purple-50 text-xs text-purple-700 ${className}`}
      >
        Illustration unavailable
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      className={className}
      onError={() =>
        setFailedSources(previous =>
          previous.includes(src) ? previous : [...previous, src]
        )
      }
    />
  );
}

/** Controlled selection: filtering never changes the chosen theme or starts audio. */
export function ThemeCardPicker({
  themes,
  selectedThemeId,
  onChange,
}: ThemeCardPickerProps) {
  const id = useId();
  const [filter, setFilter] = useState<ThemeFilter>("all");
  const visibleThemes = themesForFilter(themes, filter);
  const selectedTheme = themes.find(theme => theme.id === selectedThemeId);
  const selectedIsFiltered = Boolean(
    selectedTheme && !visibleThemes.some(theme => theme.id === selectedThemeId)
  );

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-purple-100 to-pink-100 text-purple-600"
        >
          <Sparkles className="h-5 w-5" />
        </span>
        <div>
          <h3 id={`${id}-title`} className="text-lg font-bold text-slate-900">
            Which adventure will be theirs?
          </h3>
          <p className="mt-0.5 text-sm text-slate-600">
            A little wonder. A big starring role.
          </p>
        </div>
      </div>

      <div
        role="group"
        aria-label="Filter adventures"
        className="flex flex-wrap gap-2"
      >
        {FILTERS.map(item => {
          const count = themesForFilter(themes, item.id).length;
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              aria-controls={`${id}-cards`}
              onClick={() => setFilter(item.id)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-purple-300 focus-visible:ring-offset-2 motion-reduce:transition-none sm:text-sm ${active ? "border-purple-600 bg-purple-600 text-white shadow-sm" : "border-purple-200 bg-white text-purple-800 hover:border-pink-300 hover:bg-pink-50"}`}
            >
              {item.label}
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] ${active ? "bg-white/20 text-white" : "bg-purple-50 text-purple-700"}`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <p role="status" aria-live="polite" className="text-xs text-slate-600">
        {visibleThemes.length}{" "}
        {visibleThemes.length === 1 ? "adventure" : "adventures"} to explore.
        {selectedTheme && (
          <>
            {" "}
            Selected:{" "}
            <span className="font-semibold text-purple-700">
              {selectedTheme.title}
            </span>
            .
            {selectedIsFiltered &&
              " Your choice is kept while you explore another group."}
          </>
        )}
      </p>

      <div
        id={`${id}-cards`}
        className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3"
      >
        {visibleThemes.map(theme => {
          const selected = theme.id === selectedThemeId;
          const groupLabel = FILTERS.find(
            item => item.id === themeGroup(theme.category)
          )!.label;
          return (
            <button
              key={theme.id}
              type="button"
              aria-label={`Choose ${theme.title}`}
              aria-pressed={selected}
              onClick={() => onChange(theme)}
              className={`group relative flex min-w-0 flex-col overflow-hidden rounded-3xl border-2 text-left transition-[border-color,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-purple-300 focus-visible:ring-offset-2 motion-reduce:transition-none motion-safe:hover:-translate-y-0.5 ${selected ? "border-purple-600 bg-purple-50 shadow-lg shadow-purple-100 ring-2 ring-purple-100" : "border-purple-100 bg-white shadow-sm hover:border-pink-300 hover:shadow-md"}`}
            >
              <span className="relative block aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-purple-100 via-pink-100 to-amber-50">
                <ThemeIllustration
                  theme={theme}
                  className="h-full w-full object-cover object-center transition-transform duration-300 motion-safe:group-hover:scale-105 motion-reduce:transition-none"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-purple-950/20 to-transparent"
                />
                <span
                  aria-hidden="true"
                  className={`absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full border-2 shadow-sm ${selected ? "border-white bg-purple-600 text-white" : "border-white bg-white/90"}`}
                >
                  {selected && <Check className="h-4 w-4" strokeWidth={3} />}
                </span>
              </span>
              <span className="flex flex-1 flex-col p-3 sm:p-4">
                <span className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-purple-700 sm:text-xs">
                  {groupLabel}
                  {theme.featured ? " · Featured" : ""}
                </span>
                <span className="text-sm font-bold leading-snug text-slate-900 sm:text-base">
                  {theme.title}
                </span>
                <span className="mt-1.5 text-xs leading-relaxed text-slate-600 sm:text-sm">
                  {theme.description}
                </span>
                <span
                  aria-hidden="true"
                  className={`mt-3 text-xs font-bold ${selected ? "text-purple-700" : "text-pink-700"}`}
                >
                  {selected ? "Your adventure" : "Pick this adventure"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {visibleThemes.length === 0 && (
        <p className="rounded-2xl border border-dashed border-purple-200 bg-purple-50/50 p-5 text-sm text-slate-600">
          No adventures in this group yet. Try All Adventures to find your
          story.
        </p>
      )}
    </section>
  );
}

export default ThemeCardPicker;
