import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const result = await build({
  entryPoints: [new URL("./themeTemplates.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { THEME_TEMPLATES, createThemeFromTemplate, duplicateThemeDefinition } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);

const artPrefix = "/images/themes/";

test("four original hidden starters have the approved titles, categories, artwork and music", () => {
  assert.deepEqual(THEME_TEMPLATES.map(theme => [theme.id, theme.title, theme.category, theme.defaultMusicId]), [
    ["santa-sleigh", "Santa's Missing Sleigh", "holidays", "festive-sparkle"],
    ["friendly-pumpkin", "The Friendly Pumpkin Adventure", "holidays", "playful-adventure"],
    ["winter-rescue", "Winter Wonderland Rescue", "holidays", "festive-sparkle"],
    ["birthday-blastoff", "Birthday Blastoff", "birthdays", "birthday-bounce"],
  ]);
  THEME_TEMPLATES.forEach((theme, index) => {
    assert.equal(theme.published, false);
    assert.equal(theme.imagePath, `${artPrefix}${theme.id}.webp`);
    assert.ok(theme.description.length > 0 && theme.description.length <= 500);
    assert.ok(theme.storySetting.length > 0 && theme.storySetting.length <= 1000);
    assert.ok(theme.storyTone.length > 0 && theme.storyTone.length <= 300);
    assert.match(theme.storySetting, /ages 4-8/);
    assert.match(theme.storySetting, /kind|friend|team/);
    assert.match(theme.storySetting, /hidden star|spot.*star/);
    assert.match(theme.storySetting, /unsafe|risky|no carving/);
  });
  assert.match(THEME_TEMPLATES[1].storyTone, /without scares/);
});

test("starter creation never overwrites an ID and appends at a unique sort order", () => {
  const template = THEME_TEMPLATES[0];
  const catalog = [
    { ...template, published: true, sortOrder: 5 },
    { ...template, id: "santa-sleigh-2", sortOrder: 10 },
    { ...template, id: "santa-sleigh-4", sortOrder: 11 },
  ];
  const before = JSON.stringify(catalog);
  const draft = createThemeFromTemplate(template, catalog);
  assert.equal(draft.id, "santa-sleigh-3");
  assert.equal(draft.sortOrder, 12);
  assert.equal(draft.published, false);
  assert.equal(draft.imagePath, template.imagePath);
  assert.equal(draft.storySetting, template.storySetting);
  assert.equal(draft.storyTone, template.storyTone);
  assert.equal(draft.defaultMusicId, template.defaultMusicId);
  assert.equal(JSON.stringify(catalog), before);
  assert.notEqual(draft, template);
  assert.equal(createThemeFromTemplate(template, []).id, template.id);
});

test("duplication preserves private prompts, art, no-music and original fields in a hidden new draft", () => {
  const source = { ...THEME_TEMPLATES[1], published: true, featured: true, defaultMusicId: null, sortOrder: 47 };
  const catalog = [source, { ...source, id: "friendly-pumpkin-copy", sortOrder: 3 }];
  const before = JSON.stringify(catalog);
  const copy = duplicateThemeDefinition(source, catalog);
  assert.equal(copy.id, "friendly-pumpkin-copy-2");
  assert.equal(copy.title, "The Friendly Pumpkin Adventure (copy)");
  assert.equal(copy.sortOrder, 48);
  assert.equal(copy.published, false);
  for (const key of ["description", "category", "icon", "color", "imagePath", "storySetting", "storyTone", "defaultMusicId", "featured"]) {
    assert.equal(copy[key], source[key]);
  }
  assert.equal(JSON.stringify(catalog), before);
  assert.equal(source.published, true);
});

test("long slugs and duplicate titles remain within validated limits through suffix collisions", () => {
  const long = { ...THEME_TEMPLATES[0], id: "a".repeat(64), title: "T".repeat(100) };
  const first = duplicateThemeDefinition(long, [long]);
  const second = duplicateThemeDefinition(long, [long, first]);
  assert.equal(first.id.length, 64);
  assert.ok(second.id.length <= 64);
  assert.match(second.id, /-2$/);
  assert.notEqual(first.id, second.id);
  assert.equal(first.title.length, 100);
  const starter = createThemeFromTemplate(long, [long]);
  assert.equal(starter.id.length, 64);
  assert.match(starter.id, /-2$/);
  assert.match(starter.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
});

test("a catalog at the sort-order limit uses a free valid slot without reordering anything", () => {
  const source = { ...THEME_TEMPLATES[0], sortOrder: 9999 };
  const draft = duplicateThemeDefinition(source, [source, { ...source, id: "other", sortOrder: 0 }]);
  assert.equal(draft.sortOrder, 1);
  assert.equal(source.sortOrder, 9999);
});

test("legacy themes without artwork can still be duplicated", () => {
  const legacy = { ...THEME_TEMPLATES[0], id: "legacy-custom" };
  delete legacy.imagePath;
  const draft = duplicateThemeDefinition(legacy, [legacy]);
  assert.equal(draft.id, "legacy-custom-copy");
  assert.equal("imagePath" in draft, false);
});
