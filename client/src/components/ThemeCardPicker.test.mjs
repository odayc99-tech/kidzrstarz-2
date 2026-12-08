import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

// A tiny hook harness exposes callbacks without a browser, DOM, network, or new
// test dependencies. Native keyboard behavior is asserted via button semantics;
// this is not a browser/assistive-technology integration test.
const root = new URL("../../..", import.meta.url).pathname;
const result = await build({
  stdin: {
    contents: `export * from "./client/src/components/ThemeCardPicker.tsx"; export { THEME_ARTWORK } from "./shared/themeArtwork.ts"; export { resetFilter, resetIllustration, getIllustrationFailures } from "test-hooks"; export { renderToStaticMarkup } from "react-dom/server";`,
    resolveDir: root,
    sourcefile: "theme-picker-test-entry.ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  mainFields: ["module", "main"],
  banner: { js: `import { createRequire } from "node:module"; const require = createRequire(${JSON.stringify(import.meta.url)});` },
  jsx: "automatic",
  plugins: [{
    name: "picker-hooks-only",
    setup(builder) {
      builder.onResolve({ filter: /^react$/ }, args => {
        if (args.importer.endsWith("ThemeCardPicker.tsx")) return { path: "hooks", namespace: "picker-test" };
      });
      builder.onResolve({ filter: /^test-hooks$/ }, () => ({ path: "hooks", namespace: "picker-test" }));
      builder.onLoad({ filter: /.*/, namespace: "picker-test" }, () => ({
        contents: `
          let filter = "all", failedSources = [];
          export const resetFilter = () => { filter = "all"; };
          export const resetIllustration = () => { failedSources = []; };
          export const getIllustrationFailures = () => [...failedSources];
          export const useId = () => "picker-offline-test";
          export function useState(initial) {
            if (Array.isArray(initial)) return [failedSources, value => {
              failedSources = typeof value === "function" ? value(failedSources) : value;
            }];
            return [filter, value => { filter = typeof value === "function" ? value(filter) : value; }];
          }
        `,
        loader: "js",
      }));
    },
  }],
});
const { ThemeCardPicker, ThemeIllustration, themeGroup, themesForFilter, themeIllustrationPath, THEME_ARTWORK, renderToStaticMarkup, resetFilter, resetIllustration, getIllustrationFailures } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const themes = [
  { id: "adventure", title: "Classic Adventure", description: "An old favorite.", category: "adventure", icon: "sparkles", color: "amber", defaultMusicId: "playful-adventure", featured: true, sortOrder: 0 },
  { id: "custom", title: "Owner's New World", description: "A custom discovery.", category: "owner-created", icon: "tree", color: "green", defaultMusicId: null, featured: false, sortOrder: 1, published: true },
  { id: "santa-sleigh", title: "Santa's Missing Sleigh", description: "Holiday kindness.", category: "holidays", icon: "gift", color: "red", defaultMusicId: "festive-sparkle", featured: false, sortOrder: 2, imagePath: "/manus-storage/async-images/A2vAzQJG5N5KMdVw6neE3z/image-1.webp" },
  { id: "birthday-blastoff", title: "Birthday Blastoff", description: "Birthday friendship.", category: "birthdays", icon: "rocket", color: "pink", defaultMusicId: "birthday-bounce", featured: false, sortOrder: 3 },
];

function elements(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap(child => elements(child, predicate));
  if (!tree || typeof tree !== "object" || !tree.props) return [];
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.props.children, predicate)];
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join("");
  if (tree === null || tree === undefined || typeof tree === "boolean") return "";
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  return text(tree.props?.children);
}
const buttonNamed = (tree, label) => elements(tree, element => element.type === "button" && (element.props["aria-label"] === label || text(element).startsWith(label)))[0];

const emergencyPoster = "/media/demo/star-rescue-poster.webp";
const illustrationProps = theme => ({ theme, className: "test-artwork" });
function assertDecorativeImage(tree, src) {
  assert.equal(tree.type, "img");
  assert.equal(tree.props.src, src);
  assert.equal(tree.props.alt, "");
  assert.equal(tree.props["aria-hidden"], "true");
  assert.equal(tree.props.loading, "lazy");
  assert.equal(tree.props.decoding, "async");
  assert.equal(tree.props.className, "test-artwork");
  assert.equal(typeof tree.props.onError, "function");
}
function assertUnavailable(tree) {
  assert.equal(tree.type, "span");
  assert.equal(tree.props["aria-hidden"], "true");
  assert.equal(text(tree), "Illustration unavailable");
  assert.match(tree.props.className, /test-artwork/);
  assert.equal(elements(tree, element => element.type === "img").length, 0);
}

// These tests mutate harness state synchronously and are deliberately serial.
test("all current and custom themes remain discoverable, including omitted published fields", () => {
  assert.deepEqual(themesForFilter(themes, "all"), themes);
  assert.deepEqual(themesForFilter(themes, "adventures").map(theme => theme.id), ["adventure", "custom"]);
  assert.equal(themeGroup("unexpected-category"), "adventures");
  assert.equal(themeGroup(" HOLIDAY "), "holidays");
  assert.equal(themeGroup("birthday"), "birthdays");
});

test("chips show correct counts and aria-pressed while cards are mobile two-column native buttons", () => {
  resetFilter();
  const tree = ThemeCardPicker({ themes, selectedThemeId: "custom", onChange() {} });
  for (const [label, count] of [["All Adventures", 4], ["Adventures", 2], ["Holidays", 1], ["Birthdays", 1]]) {
    const chip = buttonNamed(tree, label);
    assert.ok(chip);
    assert.equal(chip.props.type, "button");
    assert.equal(chip.props["aria-pressed"], label === "All Adventures");
    assert.equal(text(chip), `${label}${count}`);
  }
  const cards = elements(tree, element => element.type === "button" && element.props["aria-label"]?.startsWith("Choose "));
  assert.equal(cards.length, themes.length);
  assert.equal(buttonNamed(tree, "Choose Owner's New World").props["aria-pressed"], true);
  cards.forEach(card => {
    assert.equal(card.props.type, "button");
    assert.equal(typeof card.props.onClick, "function");
    assert.match(card.props.className, /focus-visible:ring-4/);
    assert.equal(card.props.tabIndex, undefined); // Native tab/Enter/Space behavior, no key interception.
    assert.equal(card.props.onKeyDown, undefined);
  });
  assert.ok(elements(tree, element => /grid-cols-2/.test(element.props.className ?? "")).length);
});

test("filtering keeps the chosen theme and never calls onChange or starts audio", () => {
  resetFilter();
  const calls = [];
  const props = { themes, selectedThemeId: "custom", onChange: theme => calls.push(theme) };
  buttonNamed(ThemeCardPicker(props), "Holidays").props.onClick();
  const holidays = ThemeCardPicker(props);
  assert.equal(buttonNamed(holidays, "Holidays").props["aria-pressed"], true);
  assert.equal(elements(holidays, element => element.type === "button" && element.props["aria-label"]?.startsWith("Choose ")).length, 1);
  assert.match(text(holidays), /Selected: Owner's New World/);
  assert.match(text(holidays), /Your choice is kept/);
  assert.equal(calls.length, 0);
  buttonNamed(holidays, "All Adventures").props.onClick();
  const all = ThemeCardPicker(props);
  assert.equal(buttonNamed(all, "Choose Owner's New World").props["aria-pressed"], true);
  buttonNamed(all, "Choose Santa's Missing Sleigh").props.onClick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], themes[2]); // Passes the actual PublicTheme, preserving parent music wiring.
  assert.equal(elements(all, element => element.type === "audio" || element.type === "video").length, 0);
});

test("approved artwork wins and all eight classic/icon mappings use distinct managed paths", () => {
  const mappings = [
    ["adventure", "sparkles"], ["fairytale", "crown"], ["space", "rocket"],
    ["underwater", "fish"], ["superhero", "shield"], ["dinosaur", "bone"],
    ["enchantedForest", "tree"], ["pirate", "anchor"],
  ];
  assert.deepEqual(Object.keys(THEME_ARTWORK).sort(), mappings.map(([id]) => id).sort());
  assert.equal(new Set(Object.values(THEME_ARTWORK)).size, 8);
  for (const [id, icon] of mappings) {
    assert.match(THEME_ARTWORK[id], /^\/images\/themes\/[^?#]+\.webp$/);
    assert.equal(themeIllustrationPath({ id, icon: icon === "sparkles" ? "rocket" : "sparkles" }), THEME_ARTWORK[id]);
    assert.equal(themeIllustrationPath({ id: "custom-world", icon }), THEME_ARTWORK[id]);
    assert.equal(themeIllustrationPath({ id, icon, imagePath: themes[2].imagePath }), themes[2].imagePath);
  }
  assert.equal(themeIllustrationPath(themes[2]), themes[2].imagePath);
  assert.equal(themeIllustrationPath(themes[3]), THEME_ARTWORK.space);
  assert.equal(themeIllustrationPath({ id: "unknown", icon: "snowflake" }), THEME_ARTWORK.fairytale);
  assert.equal(themeIllustrationPath({ id: "unknown", icon: "unknown" }), THEME_ARTWORK.adventure);
});

test("picker and gallery sources no longer contain broken CloudFront gallery URLs", async () => {
  for (const file of ["ThemeCardPicker.tsx", "GallerySection.tsx"]) {
    const source = await readFile(new URL(`./${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /cloudfront\.net|gallery-pixar-/, file);
  }
});

test("explicit artwork fails through theme default and emergency poster to a terminal placeholder", () => {
  resetIllustration();
  const props = illustrationProps({ ...themes[0], imagePath: themes[2].imagePath });
  for (const src of [props.theme.imagePath, THEME_ARTWORK.adventure, emergencyPoster]) {
    const image = ThemeIllustration(props);
    assertDecorativeImage(image, src);
    image.props.onError();
  }
  assertUnavailable(ThemeIllustration(props));
  assertUnavailable(ThemeIllustration(props));
  assert.deepEqual(getIllustrationFailures(), [props.theme.imagePath, THEME_ARTWORK.adventure, emergencyPoster]);
});

test("absent or default-identical preferred artwork is deduplicated without a fallback loop", () => {
  for (const imagePath of [undefined, THEME_ARTWORK.adventure]) {
    resetIllustration();
    const props = illustrationProps({ ...themes[0], imagePath });
    for (const src of [THEME_ARTWORK.adventure, emergencyPoster]) {
      const image = ThemeIllustration(props);
      assertDecorativeImage(image, src);
      image.props.onError();
    }
    assertUnavailable(ThemeIllustration(props));
    assertUnavailable(ThemeIllustration(props));
    assert.deepEqual(getIllustrationFailures(), [THEME_ARTWORK.adventure, emergencyPoster]);
  }
});

test("duplicate and stale error callbacks record each failed URL only once", () => {
  resetIllustration();
  const props = illustrationProps(themes[0]);
  const original = ThemeIllustration(props);
  original.props.onError();
  original.props.onError();
  assert.deepEqual(getIllustrationFailures(), [THEME_ARTWORK.adventure]);
  const emergency = ThemeIllustration(props);
  assertDecorativeImage(emergency, emergencyPoster);
  emergency.props.onError();
  original.props.onError();
  emergency.props.onError();
  assert.deepEqual(getIllustrationFailures(), [THEME_ARTWORK.adventure, emergencyPoster]);
  assertUnavailable(ThemeIllustration(props));
});

test("a new preferred URL loads after previous failures without resetting failure history", () => {
  resetIllustration();
  const props = illustrationProps({ ...themes[0], imagePath: themes[2].imagePath });
  for (let attempt = 0; attempt < 3; attempt++) ThemeIllustration(props).props.onError();
  assertUnavailable(ThemeIllustration(props));
  const failures = getIllustrationFailures();
  const changedProps = illustrationProps({ ...props.theme, imagePath: "/manus-storage/test/replacement.webp" });
  const replacement = ThemeIllustration(changedProps);
  assertDecorativeImage(replacement, changedProps.theme.imagePath);
  assert.deepEqual(getIllustrationFailures(), failures);
  replacement.props.onError();
  assertUnavailable(ThemeIllustration(changedProps));
  assert.deepEqual(getIllustrationFailures(), [...failures, changedProps.theme.imagePath]);
});

test("rendered cards expose selection and decorative lazy-loaded artwork, without private prompts", () => {
  resetFilter();
  resetIllustration();
  const html = renderToStaticMarkup(ThemeCardPicker({ themes, selectedThemeId: "santa-sleigh", onChange() {} }));
  assert.match(html, /aria-label="Choose Santa&#x27;s Missing Sleigh" aria-pressed="true"/);
  assert.match(html, /alt="" aria-hidden="true" loading="lazy"/);
  assert.match(html, /\/manus-storage\/async-images\/A2vAzQJG5N5KMdVw6neE3z\/image-1\.webp/);
  assert.doesNotMatch(html, /storySetting|storyTone|autoplay|<audio|<video/);
});

test("empty groups have helpful feedback without clearing a controlled selection", () => {
  resetFilter();
  const props = { themes: themes.slice(0, 2), selectedThemeId: "custom", onChange() { assert.fail("Filtering must not clear the selection"); } };
  buttonNamed(ThemeCardPicker(props), "Birthdays").props.onClick();
  const tree = ThemeCardPicker(props);
  assert.match(text(tree), /No adventures in this group yet/);
  assert.match(text(tree), /Selected: Owner's New World/);
  assert.match(text(tree), /0 adventures to explore/);
});

test("admin editor retains revision-safe mutations and guards draft ID collisions with correct limits", async () => {
  const source = await readFile(new URL("../pages/AdminThemes.tsx", import.meta.url), "utf8");
  assert.match(source, /expectedRevision: draftRevision/);
  assert.match(source, /expectedRevision: revision/);
  assert.match(source, /isNew && catalog\?\.themes\.some\(theme => theme\.id === draft\.id\)/);
  assert.match(source, /duplicateThemeDefinition\(theme, orderedThemes\)/);
  assert.match(source, /draftIsDirty &&\s*!window\.confirm\(\s*"Duplicate/);
  assert.match(source, /id="theme-description"[\s\S]*?maxLength=\{500\}/);
  assert.match(source, /id="story-setting"[\s\S]*?maxLength=\{1_000\}/);
  assert.match(source, /id="story-tone"[\s\S]*?maxLength=\{300\}/);
  assert.match(source, /Current saved illustration/);
  assert.match(source, /setDraft\(\{\s*\.\.\.draft,\s*imagePath: event\.target\.value \|\| undefined,?\s*\}\)/);
});
