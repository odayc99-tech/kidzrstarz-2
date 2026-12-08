import { and, eq, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import { orders } from "../../drizzle/schema";
import { generatePixarCharacter } from "../services/imageGeneration";
import { getDb, getOrderById } from "../db";
import { notifyOwner } from "../_core/notification";
import { scheduleVideoGeneration } from "./videoGenerationJob";

const activeImageJobs = new Set<number>();
const scheduledImageJobs = new Set<number>();
const IMAGE_ERROR_PREFIX = "Image: ";
const IMAGE_ERROR_MESSAGE = "Image: generation failed. Please try again.";

type ImageGenerationClaim = { updatedAt: Date };

/** Exposed for status/UI callers and focused duplicate-delivery tests. */
export function isImageGenerating(orderId: number): boolean {
  return activeImageJobs.has(orderId) || scheduledImageJobs.has(orderId);
}

function affectedRows(result: unknown): number {
  const mysqlResult = Array.isArray(result) ? result[0] : result;
  if (!mysqlResult || typeof mysqlResult !== "object") return 0;
  const value = (mysqlResult as { affectedRows?: unknown }).affectedRows;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function assetlessImage() {
  // Historical failures used an empty key. Neither a key nor a URL may be
  // present: a URL-only paid image is existing media, not permission to recreate.
  return and(
    or(isNull(orders.generatedImageKey), eq(orders.generatedImageKey, "")),
    or(isNull(orders.generatedImageUrl), eq(orders.generatedImageUrl, ""))
  );
}

function imageOwnership(orderId: number, claim: ImageGenerationClaim) {
  return and(
    eq(orders.id, orderId),
    eq(orders.paymentStatus, "paid"),
    eq(orders.status, "processing"),
    assetlessImage(),
    eq(orders.updatedAt, claim.updatedAt)
  );
}

/** Claim and read its fence under the same MySQL update lock. */
async function claimPaidImageGeneration(orderId: number): Promise<ImageGenerationClaim | null> {
  const db = await getDb();
  if (!db) {
    console.warn(`[Job] Database unavailable; image generation was not claimed for order ${orderId}`);
    return null;
  }

  return db.transaction(async (tx) => {
    const result = await tx.update(orders).set({
      status: "processing",
      // TIMESTAMP has second precision. Even a same-second/no-op status write
      // must change the fence; never advance an old lease by only one second.
      updatedAt: sql`GREATEST(CURRENT_TIMESTAMP, DATE_ADD(${orders.updatedAt}, INTERVAL 1 SECOND))`,
    }).where(and(
      eq(orders.id, orderId),
      eq(orders.paymentStatus, "paid"),
      assetlessImage(),
      or(
        inArray(orders.status, ["pending", "failed"]),
        and(eq(orders.status, "processing"), lt(orders.updatedAt, sql`DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 30 MINUTE)`))
      )
    ));
    if (affectedRows(result) !== 1) {
      console.log(`[Job] Image generation claim was not acquired for order ${orderId}`);
      return null;
    }

    // A later worker cannot replace this fence between UPDATE and SELECT.
    const [claimed] = await tx.select({ updatedAt: orders.updatedAt })
      .from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!(claimed?.updatedAt instanceof Date) || !Number.isFinite(claimed.updatedAt.getTime())) {
      throw new Error("Image claim did not return a valid database fence");
    }
    return { updatedAt: claimed.updatedAt };
  });
}

async function persistImageError(orderId: number, claim: ImageGenerationClaim): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.update(orders).set({
      status: "failed", errorMessage: IMAGE_ERROR_MESSAGE,
      updatedAt: sql`GREATEST(CURRENT_TIMESTAMP, DATE_ADD(${orders.updatedAt}, INTERVAL 1 SECOND))`,
    })
      .where(and(
        imageOwnership(orderId, claim),
        or(isNull(orders.errorMessage), like(orders.errorMessage, `${IMAGE_ERROR_PREFIX}%`))
      ));
  } catch (dbError) {
    console.error(`[Job] Failed to save image error for order ${orderId}:`, dbError);
  }
}

/** Local callbacks and the durable claim both guard paid image generation. */
export async function processImageGeneration(orderId: number): Promise<void> {
  if (activeImageJobs.has(orderId)) {
    console.log(`[Job] Image generation already in progress for order ${orderId}, skipping duplicate`);
    return;
  }
  activeImageJobs.add(orderId);
  let claim: ImageGenerationClaim | null = null;

  try {
    console.log(`[Job] Starting image generation for order ${orderId}`);
    const order = await getOrderById(orderId);
    if (!order) {
      console.error(`[Job] Order ${orderId} not found`);
      return;
    }
    if (order.paymentStatus !== "paid") {
      console.warn(`[Job] Order ${orderId} payment not confirmed, skipping generation`);
      return;
    }
    if (order.generatedImageKey) {
      console.log(`[Job] Generated image already exists for order ${orderId}, skipping generation`);
      // Never reset status: the video worker may own a processing claim.
      if (order.storyApproved && !order.videoKey) scheduleVideoGeneration(orderId);
      return;
    }
    if (order.generatedImageUrl) {
      console.warn(`[Job] Blocked order ${orderId}: existing URL-only paid image needs canonical-key recovery; not regenerating`);
      return;
    }

    claim = await claimPaidImageGeneration(orderId);
    if (!claim) return;

    const { imageUrl, imageKey } = await generatePixarCharacter(
      order.originalImageUrl,
      order.childName || "Child",
      order.userId,
      orderId,
      order.childDescription,
      order.originalImageKey
    );
    if (!imageKey) throw new Error("Image generation returned no canonical storage key");

    const db = await getDb();
    if (!db) throw new Error("Database unavailable while storing generated image");
    const result = await db.update(orders).set({
      generatedImageKey: imageKey,
      generatedImageUrl: imageUrl,
      status: "completed",
      updatedAt: sql`GREATEST(CURRENT_TIMESTAMP, DATE_ADD(${orders.updatedAt}, INTERVAL 1 SECOND))`,
      // Clear only our own error, atomically with the owned completion. A later
      // image worker must not clear an unrelated/new error in an unfenced write.
      errorMessage: sql`CASE WHEN ${orders.errorMessage} LIKE ${`${IMAGE_ERROR_PREFIX}%`} THEN NULL ELSE ${orders.errorMessage} END`,
    }).where(imageOwnership(orderId, claim));
    if (affectedRows(result) !== 1) {
      console.warn(`[Job] Image completion state changed for order ${orderId}; preserving current order state`);
      return;
    }
    console.log(`[Job] Successfully completed image generation for order ${orderId}`);

    const updatedOrder = await getOrderById(orderId);
    if (updatedOrder?.paymentStatus === "paid" && updatedOrder.generatedImageKey && updatedOrder.storyApproved && !updatedOrder.videoKey) {
      scheduleVideoGeneration(orderId);
    }
    notifyOwner({
      title: `KidzRstarz: Image Generated (Order #${orderId})`,
      content: `User received their 3D animated character image for order #${orderId}.${updatedOrder?.storyApproved ? " Video generation started." : " Awaiting story approval for video."}`,
    }).catch((error) => console.warn(`[Job] Failed to notify owner for order ${orderId}:`, error));
  } catch (error) {
    console.error(`[Job] Error processing image generation for order ${orderId}:`, error);
    if (claim) await persistImageError(orderId, claim);
    const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
    notifyOwner({
      title: `KidzRstarz: Image Generation Failed (Order #${orderId})`,
      content: `Failed to generate image for order #${orderId}: ${errorMessage}`,
    }).catch((error) => console.warn(`[Job] Failed to notify owner about image failure for order ${orderId}:`, error));
  } finally {
    activeImageJobs.delete(orderId);
  }
}

/** Queue paid generation without blocking callbacks or duplicating local work. */
export async function scheduleImageGeneration(orderId: number): Promise<void> {
  if (isImageGenerating(orderId)) {
    console.log(`[Job] Image generation already queued or active for order ${orderId}, skipping duplicate`);
    return;
  }
  scheduledImageJobs.add(orderId);
  setTimeout(() => {
    scheduledImageJobs.delete(orderId);
    processImageGeneration(orderId).catch((error) => console.error(`[Job] Unhandled image generation error for order ${orderId}:`, error));
  }, 2000);
}
