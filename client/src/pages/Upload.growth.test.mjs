import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./Upload.tsx", import.meta.url), "utf8");
test("upgraded upload page parses as TSX", () => {
  const file = ts.createSourceFile("Upload.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(file.parseDiagnostics.length, 0);
});
test("published themes use the illustrated picker without replacing the persisted music choice", () => {
  assert.match(source, /<ThemeCardPicker themes=\{publicThemes\} selectedThemeId=\{storyTheme\} onChange=\{chooseTheme\}/);
  assert.match(source, /<ThemeMusicPicker/);
  assert.match(source, /setMusicId\(defaultMusicForTheme\(theme, music\)\)/);
  assert.match(source, /publicCatalogQuery\.refetch\(\)/);
});
test("the retired personal 'use my own voice' option is gone from the upload page", () => {
  assert.doesNotMatch(source, /voiceMode/);
  assert.doesNotMatch(source, /uploadVoiceSample/);
  assert.doesNotMatch(source, /MediaRecorder|getUserMedia|startRecording|stopRecording|recordingDuration/);
  assert.doesNotMatch(source, /Use my own voice/i);
  assert.doesNotMatch(source, /"personal"/);
});
test("the chosen stock storyteller is always submitted with the order", () => {
  assert.match(
    source,
    /<NarratorPicker\s+selectedId=\{narratorId\}\s+disabled=\{isUploading\}\s+onChange=\{setNarratorId\}\s+\/>/
  );
  assert.match(source, /narratorId,\s+mimeType: "image\/jpeg"/);
  assert.match(
    source,
    /Create with \$\{NARRATOR_CHOICES\.find\(choice => choice\.id === narratorId\)\?\.name \?\? "Storyteller"\}/
  );
  assert.match(source, /Your storyteller:<\/span> \{NARRATOR_CHOICES\.find\(choice => choice\.id === narratorId\)\?\.name\}/);
});
test("best-effort guest-token storage cannot strand a created order", () => {
  const success = source.slice(source.indexOf("onSuccess: data =>"), source.indexOf("onError: error"));
  assert.match(success, /try \{\s+saveGuestToken\(data\.orderId, data\.guestToken\);\s+\} catch/);
  assert.match(success, /guestToken=\$\{data\.guestToken\}/);
});
test("the create button waits for a published theme and catalog", () => {
  assert.match(
    source,
    /!selectedTheme \|\|\s+publicCatalogQuery\.isLoading \|\|\s+Boolean\(publicCatalogQuery\.error\)/
  );
});
test("homepage theme selection is carried into upload but still resolved against published choices", () => {
  assert.match(source, /new URLSearchParams\(window\.location\.search\)\.get\("theme"\)/);
  assert.match(source, /publicThemes\.some\(theme => theme\.id === storyTheme\)/);
  assert.match(source, /freshCatalog\?\.themes\.find/);
});
