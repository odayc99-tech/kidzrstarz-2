import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("./Checkout.tsx", import.meta.url), "utf8");
const storybook = readFileSync(new URL("./Storybook.tsx", import.meta.url), "utf8");
const player = readFileSync(new URL("../components/StoryPlayer.tsx", import.meta.url), "utf8");

test("Checkout.tsx parses as TSX", () => {
  const file = ts.createSourceFile("Checkout.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(file.parseDiagnostics.length, 0);
});

test("returning from Stripe verifies the checkout session instead of relying on the webhook alone", () => {
  assert.match(source, /trpc\.orders\.verifyStripeSession\.useMutation\(\)/);
  assert.match(source, /searchParams\.get\("session_id"\)/);
  assert.match(source, /verifyStripeSession\s*\.mutateAsync\(\{ orderId, sessionId/);
});

test("payment confirmation keeps polling while pending and never reverts to a second payment", () => {
  assert.match(source, /if \(paymentPending\) return 3000/);
  assert.match(source, /paymentSlow/);
  assert.doesNotMatch(source, /setPaymentPending\(false\);\s*\n\s*\}, 60000\)/);
});

test("a paid storybook never shows the after-payment placeholder", () => {
  assert.match(player, /emptyMessage \?\? "Your animated storybook will appear here after payment"/);
  assert.match(storybook, /order\?\.paymentStatus === "paid"[\s\S]{0,120}is being generated/);
});
