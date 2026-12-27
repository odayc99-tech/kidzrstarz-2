import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const suites = [
  "server/_core/env.image-model.repair.test.ts",
  "server/_core/production-upgrade.test.ts",
  "server/_core/auth.production.test.ts",
  "server/_core/imageGeneration.repair.test.ts",
  "server/adminNarrators.test.ts",
  "server/checkout.preview.repair.test.ts",
  "server/db.production-payment.test.ts",
  "server/db.preview-fence.repair.test.ts",
  "server/downloadFile.repair.test.ts",
  "server/jobs/imageGenerationJob.paid.repair.test.ts",
  "server/jobs/narrationRecoveryJob.test.ts",
  "server/jobs/previewGenerationJob.repair.test.ts",
  "server/jobs/storyGeneration.experience.test.ts",
  "server/jobs/videoGenerationJob.paid.repair.test.ts",
  "server/player.paid.repair.test.ts",
  "server/routers/orders.experience.test.ts",
  "server/routers/orders.narration.repair.test.ts",
  "server/routers/orders.paid.repair.test.ts",
  "server/routers/orders.preview.repair.test.ts",
  "server/routers/themes.experience.test.ts",
  "server/routes/privateDownloads.paid.repair.test.ts",
  "server/services/experienceCatalog.experience.test.ts",
  "server/services/imageGeneration.paid.repair.test.ts",
  "server/services/narratorAuditions.test.ts",
  "server/services/paymentContext.paid.repair.test.ts",
  "server/services/previewGeneration.repair.test.ts",
  "server/services/privateMediaDelivery.paid.repair.test.ts",
  "server/services/ttsService.paid.repair.test.ts",
  "server/services/videoCompatibility.repair.test.ts",
  "server/services/videoComposition.paid.repair.test.ts",
  "server/services/voiceSample.test.ts",
  "server/storage.repair.test.ts",
  "server/storybook.download.repair.test.ts",
  "server/storybook.narration.repair.test.ts",
  "server/webhooks/stripe.paid.repair.test.ts",
];
// New rebuild tests are explicitly named, not broad legacy integrations.
for (const dir of ["server/_core", "server/services"]) {
  for (const name of readdirSync(path.join(root, dir))) {
    if (name.endsWith("test-rebuild.test.ts")) suites.push(`${dir}/${name}`);
  }
}
for (const suite of suites) {
  if (!existsSync(path.join(root, suite))) throw new Error(`Missing offline suite: ${suite}`);
}
const env = { NODE_ENV: "test", CI: "true" };
for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"]) {
  if (process.env[key]) env[key] = process.env[key];
}
env.NODE_OPTIONS = `--require=${path.join(root, "scripts/offline-network-guard.cjs")}`;
console.log(`Running ${suites.length} selected suites with no provider/DB credentials and network disabled.`);
const result = spawnSync(process.execPath, [
  path.join(root, "node_modules/vitest/vitest.mjs"),
  "run", ...suites, "--maxWorkers=2", "--minWorkers=1",
], { cwd: root, env, stdio: "inherit" });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const frontendSuites = [
  "client/src/pages/Home.homepage.test.mjs",
  "shared/themeTemplates.test.mjs",
  "client/src/components/ThemeCardPicker.test.mjs",
  "client/src/components/SampleAdventuresSection.test.mjs",
  "client/src/components/NarratorPicker.test.mjs",
  "client/src/pages/Upload.growth.test.mjs",
  "client/src/pages/Checkout.payment.test.mjs",
  "client/src/pages/Storybook.failure.test.mjs",
];
const frontendResult = spawnSync(process.execPath, ["--test", ...frontendSuites], {
  cwd: root, env, stdio: "inherit",
});
if (frontendResult.error) throw frontendResult.error;
process.exit(frontendResult.status ?? 1);
