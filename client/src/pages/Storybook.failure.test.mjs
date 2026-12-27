import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./Storybook.tsx", import.meta.url), "utf8");

test("storybook page parses as TSX", () => {
  const file = ts.createSourceFile("Storybook.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(file.parseDiagnostics.length, 0);
});

test("a failed paid storybook shows the stored error instead of looking stuck", () => {
  assert.match(
    source,
    /order\?\.paymentStatus === "paid" &&\s+order\.status === "failed" &&\s+order\.errorMessage &&\s+!hasScenes/
  );
  assert.match(source, /role="alert"/);
  assert.match(source, /\{order\.errorMessage\} Click "Generate Storybook" above to try/);
});

test("retrying generation refreshes the order so the failure notice clears", () => {
  const retry = source.slice(
    source.indexOf("const triggerVideo = trpc.orders.triggerVideoGeneration.useMutation"),
    source.indexOf("const regenerateStorybook")
  );
  assert.match(retry, /refetchOrder\(\);/);
  assert.match(retry, /refetchScenes\(\);/);
});
