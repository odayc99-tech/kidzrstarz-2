import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle as offlineDrizzle } from "drizzle-orm/mysql-proxy";
import { orders } from "../drizzle/schema";

const m = vi.hoisted(() => ({ factory: vi.fn(), read: vi.fn(), image: vi.fn(), preview: vi.fn(), notify: vi.fn(), video: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: m.factory }));
vi.mock("./db", async (importOriginal) => ({
  ...await importOriginal<typeof import("./db")>(), getOrderById: m.read,
})); // The real helper's lexical getDb must still reach the mocked factory.
vi.mock("./services/imageGeneration", () => ({ generatePixarCharacter: m.image }));
vi.mock("./services/previewGeneration", () => ({ generatePreviewImage: m.preview }));
vi.mock("./_core/notification", () => ({ notifyOwner: m.notify }));
vi.mock("./jobs/videoGenerationJob", () => ({ scheduleVideoGeneration: m.video }));

import { updateOrderWithPreview } from "./db";
import { processImageGeneration } from "./jobs/imageGenerationJob";
import { processPreviewGeneration } from "./jobs/previewGenerationJob";

type Write = { sql: string; params: unknown[]; fields: string[]; affectedRows: number };
let row: Record<string, any>;
let writes: Write[];
let fenceReads: Array<{ sql: string; params: unknown[]; updatedAt: Date }>;
let pendingTransaction: Promise<void>;
let inTransaction = false;
const databaseNow = new Date("2026-12-08T03:00:00.750Z");
const currentTimestamp = () => Math.floor(Date.now() / 1000) * 1000;
const finalImage = { imageKey: "22/generated/final.png", imageUrl: "https://mock.invalid/final.png" };
const previewImage = { imageKey: "22/previews/new.png", imageUrl: "https://mock.invalid/preview.png" };
const selfAssignment = /`updatedAt`\s*=\s*`orders`\.`updatedAt`/;

// Compile real MySQL queries; execute ONLY the small SQL grammar used by these workers.
// Unknown statements/predicates fail closed. Results come from predicate evaluation,
// never a queue of canned affectedRows values or unconditional completion success.
const compiledDb = offlineDrizzle(async (sql, params, method) => {
  if (sql.startsWith("select ")) {
    expect(method).toBe("all");
    expect(sql).toBe("select `updatedAt` from `orders` where `orders`.`id` = ? limit ?");
    expect(params).toHaveLength(2);
    expect(params[1]).toBe(1);
    expect(inTransaction).toBe(true); // The claim UPDATE and fence SELECT share a lock.
    if (params[0] !== row.id) return { rows: [] };
    fenceReads.push({ sql, params: [...params], updatedAt: new Date(row.updatedAt) });
    // Proxy SELECTs return positional driver values, not already-mapped objects.
    return { rows: [[orders.updatedAt.mapToDriverValue(row.updatedAt)]] };
  }
  expect(method).toBe("execute");
  const match = /^update `orders` set (.+) where (.+)$/.exec(sql);
  if (!match) throw new Error(`Unsupported offline statement: ${sql}`);
  let parameter = 0;
  const changes: Record<string, any> = {};
  const fields: string[] = [];
  // Commas inside GREATEST/DATE_ADD must not split SET assignments.
  const assignments: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < match[1].length; index++) {
    const character = match[1][index];
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth < 0) throw new Error("Unbalanced offline assignment");
    if (character === "," && depth === 0) {
      assignments.push(match[1].slice(start, index).trim());
      start = index + 1;
    }
  }
  expect(depth).toBe(0);
  assignments.push(match[1].slice(start).trim());
  for (const assignment of assignments) {
    const part = /^`(\w+)` = (.+)$/.exec(assignment);
    if (!part) throw new Error(`Unsupported offline assignment: ${assignment}`);
    fields.push(part[1]);
    const column = /^`orders`\.`(\w+)`$/.exec(part[2]);
    if (part[2] === "?") changes[part[1]] = params[parameter++];
    else if (column && Object.hasOwn(row, column[1])) changes[part[1]] = row[column[1]];
    else if (part[2] === "GREATEST(CURRENT_TIMESTAMP, DATE_ADD(`orders`.`updatedAt`, INTERVAL 1 SECOND))") {
      changes[part[1]] = new Date(Math.max(currentTimestamp(), row.updatedAt.getTime() + 1000));
    } else if (part[2] === "CASE WHEN `orders`.`errorMessage` LIKE ? THEN NULL ELSE `orders`.`errorMessage` END") {
      const pattern = params[parameter++];
      expect(pattern).toBe("Image: %");
      changes[part[1]] = row.errorMessage?.startsWith("Image: ") ? null : row.errorMessage;
    } else throw new Error(`Unsupported offline assignment: ${assignment}`);
  }
  const tokens = match[2].replaceAll("`orders`.", "").replaceAll("`", "")
    .match(/[a-zA-Z]\w*|\d+|[(),?=<>]/g)!;
  const take = () => {
    const token = tokens.shift();
    if (!token) throw new Error("Incomplete offline predicate");
    return token;
  };
  const consume = (expected: string) => expect(take()).toBe(expected);
  const value = (token: string): any => {
    if (token === "DATE_SUB") {
      for (const expected of ["(", "CURRENT_TIMESTAMP", ",", "INTERVAL", "30", "MINUTE", ")"]) consume(expected);
      return orders.updatedAt.mapToDriverValue(new Date(currentTimestamp() - 30 * 60 * 1000));
    }
    if (token !== "?" && !Object.hasOwn(row, token)) throw new Error(`Unsupported offline value: ${token}`);
    const result = token === "?" ? params[parameter++] : row[token];
    return result instanceof Date ? orders.updatedAt.mapToDriverValue(result) : result;
  };
  function combine(operator: string, next: () => boolean): boolean {
    let result = next();
    while (tokens[0] === operator) {
      take();
      const right = next(); // Always consume RHS, even if logical evaluation short-circuits.
      result = operator === "and" ? result && right : result || right;
    }
    return result;
  }
  function expression(): boolean { return combine("or", () => combine("and", atom)); }
  function atom(): boolean {
    if (tokens[0] === "(") { take(); const result = expression(); consume(")"); return result; }
    const left = value(take());
    const operator = take();
    if (operator === "is") { consume("null"); return left == null; }
    if (operator === "in") {
      consume("(");
      const options = [value(take())];
      while (tokens[0] === ",") { take(); options.push(value(take())); }
      consume(")");
      return options.includes(left);
    }
    const right = value(take());
    if (operator === "=") return left != null && left === right;
    if (operator === "<") return left != null && left < right;
    if (operator === "like") {
      if (typeof right !== "string" || !right.endsWith("%")) throw new Error("Unsupported LIKE pattern");
      return typeof left === "string" && left.startsWith(right.slice(0, -1));
    }
    throw new Error(`Unsupported offline operator: ${operator}`);
  }
  const affectedRows = Number(expression());
  expect(tokens).toEqual([]);
  expect(parameter).toBe(params.length);
  if (affectedRows) {
    Object.assign(row, changes);
    // An explicit timestamp expression (including self-assignment) overrides ON UPDATE.
    if (!fields.includes("updatedAt")) row.updatedAt = new Date(currentTimestamp());
  }
  writes.push({ sql, params: [...params], fields, affectedRows });
  return { rows: [{ affectedRows }] };
});

// mysql-proxy cannot open transactions. Keep its real compiler and serialize the
// fake transaction callbacks, as the focused worker model does, with rollback.
const fakeDb = Object.assign(compiledDb, {
  transaction: vi.fn((callback: (tx: typeof compiledDb) => Promise<unknown>) => {
    const result = pendingTransaction.then(async () => {
      const previous = structuredClone(row);
      inTransaction = true;
      try { return await callback(compiledDb); }
      catch (error) { row = previous; throw error; }
      finally { inTransaction = false; }
    });
    pendingTransaction = result.then(() => undefined, () => undefined);
    return result;
  }),
});

async function pausedImage() {
  let resolve!: (result: typeof finalImage) => void;
  let reject!: (error: Error) => void;
  let entered!: () => void;
  const started = new Promise<void>((done) => { entered = done; });
  m.image.mockImplementation(() => new Promise((yes, no) => { resolve = yes; reject = no; entered(); }));
  const running = processImageGeneration(22);
  await Promise.race([started, running.then(() => { throw new Error("Image worker finished before calling the offline provider mock"); })]);
  expect(row.status).toBe("processing");
  expect(writes[0].affectedRows).toBe(1);
  expect(fakeDb.transaction).toHaveBeenCalledTimes(1);
  expect(fenceReads).toHaveLength(1);
  expect(fenceReads[0].params).toEqual([22, 1]);
  expect(fenceReads[0].updatedAt).toEqual(row.updatedAt);
  expect(inTransaction).toBe(false); // No provider work holds the claim lock.
  expect(writes[0].sql).toContain("GREATEST(CURRENT_TIMESTAMP, DATE_ADD(`orders`.`updatedAt`, INTERVAL 1 SECOND))");
  expect(row.updatedAt).toEqual(new Date(currentTimestamp()));
  return { running, release: () => resolve(finalImage), fail: () => reject(new Error("offline provider failure")) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(databaseNow);
  vi.stubEnv("DATABASE_URL", "mysql://fake.invalid/offline-only"); // Factory is mocked; never a real client.
  row = {
    id: 22, userId: 7, paymentStatus: "paid", status: "pending", storyApproved: true,
    originalImageKey: "22/original.jpg", originalImageUrl: "https://mock.invalid/original.jpg",
    childName: "Test child", childDescription: "short curls", generatedImageKey: null,
    generatedImageUrl: null, previewImageKey: null, previewImageUrl: null, videoKey: null,
    errorMessage: null, updatedAt: new Date("2026-11-01T18:00:00.000Z"),
  };
  writes = [];
  fenceReads = [];
  pendingTransaction = Promise.resolve();
  inTransaction = false;
  m.factory.mockReturnValue(fakeDb);
  m.read.mockImplementation(async (id: number) => id === row.id ? structuredClone(row) : null);
  m.preview.mockResolvedValue(previewImage);
  m.notify.mockResolvedValue(undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("actual preview SQL preserves paid-image ownership fences", () => {
  it("self-assigns the live timestamp and emits only preview fields plus updatedAt", async () => {
    const liveTimestamp = new Date("2026-11-01T19:00:00.000Z");
    row.updatedAt = liveTimestamp;
    await updateOrderWithPreview(22, {
      previewImageKey: previewImage.imageKey, previewImageUrl: previewImage.imageUrl,
      ...{ paymentStatus: "unpaid", status: "failed", generatedImageKey: "forbidden", generatedImageUrl: "forbidden" },
    });
    expect(writes[0].sql).toMatch(selfAssignment);
    expect(writes[0].fields).toEqual(["previewImageKey", "previewImageUrl", "updatedAt"]);
    expect(writes[0].params).toEqual([previewImage.imageKey, previewImage.imageUrl, 22]);
    expect(row.updatedAt).toEqual(liveTimestamp);
    expect(row).toMatchObject({ paymentStatus: "paid", status: "pending", generatedImageKey: null });
  });

  it.each([
    { error: "Image: earlier failure", offset: -60_000, expected: null },
    { error: "Preview: earlier failure", offset: 0, expected: "Preview: earlier failure" },
    { error: "Story: preserve unrelated failure", offset: 5000, expected: "Story: preserve unrelated failure" },
  ])("advances the fence and conditionally clears $error with actual MySQL SQL", async ({ error, offset, expected }) => {
    row.updatedAt = new Date(currentTimestamp() + offset);
    row.errorMessage = error;
    m.image.mockResolvedValue(finalImage);

    await processImageGeneration(22);

    const claimTimestamp = new Date(Math.max(currentTimestamp(), currentTimestamp() + offset + 1000));
    expect(fakeDb.transaction).toHaveBeenCalledTimes(1);
    expect(fenceReads).toHaveLength(1);
    expect(fenceReads[0].updatedAt).toEqual(claimTimestamp);
    expect(writes).toHaveLength(2);
    expect(writes.map((write) => write.affectedRows)).toEqual([1, 1]);
    for (const write of writes) {
      expect(write.sql).toContain("GREATEST(CURRENT_TIMESTAMP, DATE_ADD(`orders`.`updatedAt`, INTERVAL 1 SECOND))");
      expect(write.sql).not.toMatch(selfAssignment);
    }
    expect(writes[1].sql).toContain("CASE WHEN `orders`.`errorMessage` LIKE ? THEN NULL ELSE `orders`.`errorMessage` END");
    expect(writes[1].sql).toContain("`orders`.`updatedAt` = ?");
    expect(writes[1].params).toContain("Image: %");
    expect(writes[1].params.at(-1)).toBe(orders.updatedAt.mapToDriverValue(claimTimestamp));
    expect(row.updatedAt).toEqual(new Date(claimTimestamp.getTime() + 1000));
    expect(row).toMatchObject({ status: "completed", generatedImageKey: finalImage.imageKey, errorMessage: expected });
    expect(m.video).toHaveBeenCalledTimes(1);
    expect(m.video).toHaveBeenCalledWith(22);
  });

  it.each(["helper", "preview recovery", "preview failure"])("completes a paused paid image after %s and schedules video once", async (mode) => {
    if (mode === "preview recovery") row.errorMessage = "Preview: earlier failure";
    const image = await pausedImage();
    const fence = new Date(row.updatedAt);
    try {
      if (mode === "helper") await updateOrderWithPreview(22, { previewImageKey: previewImage.imageKey });
      else {
        if (mode === "preview failure") m.preview.mockRejectedValue(new Error("offline preview failure"));
        await processPreviewGeneration(22);
      }
      expect(row.updatedAt).toEqual(fence);
      expect(writes.slice(1).length).toBe(mode === "preview recovery" ? 2 : 1);
      for (const write of writes.slice(1)) {
        expect(write.sql).toMatch(selfAssignment);
        expect(write.fields.every((field) => ["previewImageKey", "previewImageUrl", "errorMessage", "updatedAt"].includes(field))).toBe(true);
      }
      expect(row.errorMessage).toBe(mode === "preview failure" ? "Preview: generation failed. Please try again." : null);
    } finally { image.release(); await image.running; }
    expect(row).toMatchObject({ paymentStatus: "paid", status: "completed", generatedImageKey: finalImage.imageKey });
    expect(writes.find((write) => write.fields.includes("generatedImageKey"))?.affectedRows).toBe(1);
    expect(m.video).toHaveBeenCalledTimes(1);
    expect(m.video).toHaveBeenCalledWith(22);
  });

  it.each(["completion", "failure"])("rejects stale image %s after a genuinely newer timestamp", async (outcome) => {
    const image = await pausedImage();
    row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
    row.errorMessage = "Image: newer owner"; // Would permit failure CAS absent its timestamp predicate.
    await updateOrderWithPreview(22, { previewImageKey: previewImage.imageKey });
    const newerState = structuredClone(row);
    if (outcome === "completion") image.release(); else image.fail();
    await image.running;
    expect(writes.at(-1)?.affectedRows).toBe(0);
    expect(writes.at(-1)?.sql).toContain("`orders`.`updatedAt` = ?");
    expect(row).toEqual(newerState);
    expect(m.video).not.toHaveBeenCalled();
  });

  it("accepts a current owner's failure rather than rejecting every error write", async () => {
    const image = await pausedImage();
    const claimTimestamp = new Date(row.updatedAt);
    image.fail();
    await image.running;
    expect(writes.at(-1)?.affectedRows).toBe(1);
    expect(row.updatedAt).toEqual(new Date(claimTimestamp.getTime() + 1000));
    expect(row).toMatchObject({ status: "failed", paymentStatus: "paid", generatedImageKey: null, errorMessage: "Image: generation failed. Please try again." });
    expect(m.video).not.toHaveBeenCalled();
  });
});
