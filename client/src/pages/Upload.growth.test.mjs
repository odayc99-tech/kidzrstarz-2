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
test("the explicit personal or stock choice is submitted before creation", () => {
  assert.match(source, /narratorId: voiceMode === "personal" \? "personal" : narratorId/);
  assert.match(source, /voiceMode === "personal" && \(!voiceBlob \|\| recordingDuration < 10\)/);
  assert.match(source, /disabled=\{isRecording \|\| isUploading \|\| Boolean\(pendingVoiceOrder\)\}/);
});
test("personal upload is awaited; failure reuses the existing order without another paid creation", () => {
  assert.match(source, /onSuccess: async data/);
  assert.match(source, /await uploadVoiceSample\(data\.orderId/);
  assert.match(source, /setPendingVoiceOrder\(\{ orderId: data\.orderId/);
  const retry = source.slice(source.indexOf("if (pendingVoiceOrder) {"), source.indexOf("// Do not send a stale selection"));
  assert.match(retry, /await uploadVoiceSample\(pendingVoiceOrder\.orderId/);
  assert.doesNotMatch(retry, /createOrderMutation|compressImage|refetch\(/);
  assert.match(retry, /return;/);
});
test("the recording controls release microphone tracks and blob URLs", () => {
  assert.match(source, /recorder\?\.stream\.getTracks\(\)\.forEach\(track => track\.stop\(\)\)/);
  assert.match(source, /URL\.revokeObjectURL\(voiceUrl\)/);
  assert.match(source, /Retry Voice Upload/);
  assert.doesNotMatch(source, /Skip & Create Character/);
});

test("best-effort guest-token storage cannot strand a created order", () => {
  const success = source.slice(source.indexOf("onSuccess: async data"), source.indexOf("onError: error"));
  assert.match(success, /try \{\s+saveGuestToken\(data\.orderId, data\.guestToken\);\s+\} catch/);
  const retained = success.indexOf("setPendingVoiceOrder({ orderId: data.orderId");
  const upload = success.indexOf("await uploadVoiceSample(data.orderId");
  assert.ok(retained >= 0 && retained < upload);
  assert.match(success, /guestToken=\$\{data\.guestToken\}/);
});
test("existing-order voice upload retry is not disabled by current theme discovery", () => {
  assert.match(source, /\(!pendingVoiceOrder && \(\s+!selectedTheme \|\|\s+publicCatalogQuery\.isLoading \|\|\s+Boolean\(publicCatalogQuery\.error\)\s+\)\)/);
});

test("homepage theme selection is carried into upload but still resolved against published choices", () => {
  assert.match(source, /new URLSearchParams\(window\.location\.search\)\.get\("theme"\)/);
  assert.match(source, /publicThemes\.some\(theme => theme\.id === storyTheme\)/);
  assert.match(source, /freshCatalog\?\.themes\.find/);
  assert.match(source, /isRecording && recordingDuration >= 30/);
});
