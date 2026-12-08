import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { handleStripeWebhook } from "../webhooks/stripe";
import { injectOgMetaTags } from "../middleware/ogMetaTags";
import { registerPrivateDownloads } from "../routes/privateDownloads";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Exact public marketing aliases only; never sign arbitrary private S3 keys.
  app.get("/manus-storage/public/async-images/7laPqKH6dPLAcX1cjwi0FB/image-1.webp", (_req, res) => res.redirect(307, "/images/themes/adventure.webp"));
  app.get("/manus-storage/public/async-images/7laPqKH6dPLAcX1cjwi0FB/image-2.webp", (_req, res) => res.redirect(307, "/images/themes/fairytale.webp"));
  app.get("/manus-storage/public/async-images/7laPqKH6dPLAcX1cjwi0FB/image-3.webp", (_req, res) => res.redirect(307, "/images/themes/space.webp"));
  app.get("/manus-storage/public/async-images/7laPqKH6dPLAcX1cjwi0FB/image-4.webp", (_req, res) => res.redirect(307, "/images/themes/underwater.webp"));
  app.get("/manus-storage/public/async-images/7laPqKH6dPLAcX1cjwi0FB/image-5.webp", (_req, res) => res.redirect(307, "/images/themes/superhero.webp"));
  app.get("/manus-storage/public/async-images/D0X2uMzM0V4daGkgVrIz4S/image-1.webp", (_req, res) => res.redirect(307, "/images/themes/dinosaur.webp"));
  app.get("/manus-storage/public/async-images/D0X2uMzM0V4daGkgVrIz4S/image-2.webp", (_req, res) => res.redirect(307, "/images/themes/pirate.webp"));
  app.get("/manus-storage/public/async-images/D0X2uMzM0V4daGkgVrIz4S/image-3.webp", (_req, res) => res.redirect(307, "/images/themes/enchanted-forest.webp"));
  app.get("/manus-storage/async-images/A2vAzQJG5N5KMdVw6neE3z/image-1.webp", (_req, res) => res.redirect(307, "/images/themes/santa-sleigh.webp"));
  app.get("/manus-storage/async-images/A2vAzQJG5N5KMdVw6neE3z/image-2.webp", (_req, res) => res.redirect(307, "/images/themes/friendly-pumpkin.webp"));
  app.get("/manus-storage/async-images/A2vAzQJG5N5KMdVw6neE3z/image-3.webp", (_req, res) => res.redirect(307, "/images/themes/winter-rescue.webp"));
  app.get("/manus-storage/async-images/A2vAzQJG5N5KMdVw6neE3z/image-4.webp", (_req, res) => res.redirect(307, "/images/themes/birthday-blastoff.webp"));
  app.get("/manus-storage/star-rescue-v2_87edc976.mp4", (_req, res) => res.redirect(307, "/media/demo/star-rescue-v2.mp4"));
  app.get("/manus-storage/bubbles-animated-v4-audition_7399cc0e.mp3", (_req, res) => res.redirect(307, "/audio/narrators/bubbles-animated-v4.mp3"));
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok", application: "kidzrstarz" });
  });

  // Stripe signature verification requires the untouched raw request body.
  app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);
  app.post("/api/webhooks/stripe", express.raw({ type: "application/json" }), handleStripeWebhook);
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerOAuthRoutes(app);
  registerPrivateDownloads(app);
  app.use(
    "/api/trpc",
    createExpressMiddleware({ router: appRouter, createContext })
  );
  app.use(injectOgMetaTags);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("PORT must be an integer between 1024 and 65535");
  }
  server.on("error", (error) => {
    console.error("The configured application port could not be started:", error.message);
    process.exitCode = 1;
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`KidzRstarz server listening on port ${port}`);
  });
}

startServer().catch((error: unknown) => {
  console.error("KidzRstarz server startup failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
});
