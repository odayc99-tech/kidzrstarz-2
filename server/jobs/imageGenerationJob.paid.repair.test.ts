import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generatePixarCharacter: vi.fn(),
  getOrderById: vi.fn(),
  getDb: vi.fn(),
  notifyOwner: vi.fn(),
  scheduleVideoGeneration: vi.fn(),
  and: vi.fn(),
  eq: vi.fn(),
  inArray: vi.fn(),
  isNull: vi.fn(),
  like: vi.fn(),
  lt: vi.fn(),
  or: vi.fn(),
  sql: vi.fn(),
}));

vi.mock("../services/imageGeneration", () => ({ generatePixarCharacter: mocks.generatePixarCharacter }));
vi.mock("../db", () => ({ getOrderById: mocks.getOrderById, getDb: mocks.getDb }));
vi.mock("../_core/notification", () => ({ notifyOwner: mocks.notifyOwner }));
vi.mock("./videoGenerationJob", () => ({ scheduleVideoGeneration: mocks.scheduleVideoGeneration }));
vi.mock("../../drizzle/schema", () => ({
  orders: {
    id: "orders.id",
    paymentStatus: "orders.paymentStatus",
    generatedImageKey: "orders.generatedImageKey",
    generatedImageUrl: "orders.generatedImageUrl",
    status: "orders.status",
    updatedAt: "orders.updatedAt",
    errorMessage: "orders.errorMessage",
  },
}));
vi.mock("drizzle-orm", () => ({
  and: mocks.and,
  eq: mocks.eq,
  inArray: mocks.inArray,
  isNull: mocks.isNull,
  like: mocks.like,
  lt: mocks.lt,
  or: mocks.or,
  sql: mocks.sql,
}));

import {
  isImageGenerating,
  processImageGeneration,
  scheduleImageGeneration,
} from "./imageGenerationJob";

const claimTime = new Date("2026-11-01T18:00:00.000Z");

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 22,
    status: "pending",
    paymentStatus: "paid",
    originalImageKey: "orders/22/original.jpg",
    originalImageUrl: "https://legacy.example/original.jpg",
    generatedImageKey: null,
    generatedImageUrl: null,
    videoKey: null,
    childName: "Test child",
    childDescription: "short curls",
    userId: 7,
    storyApproved: false,
    errorMessage: null,
    updatedAt: claimTime,
    ...overrides,
  };
}

function database(results: Array<unknown> = [{ affectedRows: 1 }, { affectedRows: 1 }]) {
  const where = vi.fn(() => Promise.resolve(results.shift() ?? { affectedRows: 1 }));
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  const db = {
    update,
    select: vi.fn(() => ({ from: () => ({ where: () => ({ limit: async () => [{ updatedAt: claimTime }] }) }) })),
    transaction: vi.fn(),
  };
  db.transaction.mockImplementation(async (callback) => callback(db));
  return { db, update, set, where };
}

function configureClaimableJob(options: {
  initial?: Record<string, unknown>;
  claimed?: Record<string, unknown>;
  updated?: Record<string, unknown>;
  results?: Array<unknown>;
} = {}) {
  const sql = database(options.results);
  mocks.getDb.mockResolvedValue(sql.db);
  mocks.getOrderById
    .mockResolvedValueOnce(order(options.initial))
    .mockResolvedValueOnce(order({
      status: "completed",
      generatedImageKey: "orders/22/generated/final.png",
      ...options.updated,
    }));
  return sql;
}

function modelDatabase(initial: Record<string, unknown> = {}) {
  const state = order(initial) as Record<string, any>;
  const writes: Array<{ values: Record<string, any>; condition: any; affectedRows: number }> = [];
  function matches(condition: any): boolean {
    if (condition.and) return condition.and.every(matches);
    if (condition.or) return condition.or.some(matches);
    const field = (name: string) => state[name.replace("orders.", "")];
    if (condition.eq) {
      const [name, value] = condition.eq;
      return field(name) instanceof Date && value instanceof Date ? +field(name) === +value : field(name) === value;
    }
    if (condition.inArray) return condition.inArray[1].includes(field(condition.inArray[0]));
    if (condition.isNull) return field(condition.isNull) == null;
    if (condition.like) return (field(condition.like[0]) || "").startsWith(condition.like[1].replace(/%$/, ""));
    if (condition.lt) {
      expect(condition.lt[1].text).toBe("DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 30 MINUTE)");
      return +field(condition.lt[0]) < Math.floor(Date.now() / 1000) * 1000 - 30 * 60 * 1000;
    }
    throw new Error(`Unmodelled condition ${JSON.stringify(condition)}`);
  }
  const db = {
    transaction: vi.fn(),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ updatedAt: state.updatedAt }] }) }) }),
    update: () => ({ set: (values: Record<string, any>) => ({ where: async (condition: any) => {
      const affectedRows = matches(condition) ? 1 : 0;
      writes.push({ values, condition, affectedRows });
      if (affectedRows) {
        const previous = state.updatedAt;
        for (const [key, value] of Object.entries(values)) {
          if (value?.text?.startsWith("GREATEST")) state[key] = new Date(Math.max(Math.floor(Date.now() / 1000) * 1000, +previous + 1000));
          else if (value?.text?.startsWith("CASE")) {
            if (state.errorMessage?.startsWith("Image: ")) state.errorMessage = null;
          } else state[key] = value;
        }
      }
      return [{ affectedRows }, []];
    } }) }),
  };
  let pending = Promise.resolve();
  db.transaction.mockImplementation((callback) => {
    const result = pending.then(() => callback(db));
    pending = result.then(() => undefined, () => undefined);
    return result;
  });
  mocks.getDb.mockResolvedValue(db);
  mocks.getOrderById.mockImplementation(async () => ({ ...state }));
  return { state, writes, db };
}

describe("paid image worker duplicate and claim repair", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    mocks.and.mockImplementation((...parts: unknown[]) => ({ and: parts }));
    mocks.eq.mockImplementation((...parts: unknown[]) => ({ eq: parts }));
    mocks.inArray.mockImplementation((...parts: unknown[]) => ({ inArray: parts }));
    mocks.isNull.mockImplementation((field: unknown) => ({ isNull: field }));
    mocks.like.mockImplementation((...parts: unknown[]) => ({ like: parts }));
    mocks.lt.mockImplementation((...parts: unknown[]) => ({ lt: parts }));
    mocks.or.mockImplementation((...parts: unknown[]) => ({ or: parts }));
    mocks.sql.mockImplementation((strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }));
    mocks.generatePixarCharacter.mockResolvedValue({
      imageKey: "orders/22/generated/final.png",
      imageUrl: "https://storage.example/final.png",
    });
    mocks.notifyOwner.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("forwards the stored original key, completes a claimed image, and waits for story approval before video", async () => {
    const sql = configureClaimableJob();

    await processImageGeneration(22);

    expect(mocks.generatePixarCharacter).toHaveBeenCalledWith(
      "https://legacy.example/original.jpg",
      "Test child",
      7,
      22,
      "short curls",
      "orders/22/original.jpg"
    );
    expect(sql.set).toHaveBeenNthCalledWith(1, { status: "processing", updatedAt: expect.objectContaining({ text: expect.stringContaining("GREATEST(CURRENT_TIMESTAMP") }) });
    expect(sql.set).toHaveBeenNthCalledWith(2, expect.objectContaining({
      generatedImageKey: "orders/22/generated/final.png",
      generatedImageUrl: "https://storage.example/final.png",
      status: "completed",
    }));
    expect(mocks.scheduleVideoGeneration).not.toHaveBeenCalled();
    expect(isImageGenerating(22)).toBe(false);
  });

  it("deduplicates queued callbacks before the worker launches", async () => {
    vi.useFakeTimers();
    configureClaimableJob();

    await scheduleImageGeneration(22);
    await scheduleImageGeneration(22);
    expect(isImageGenerating(22)).toBe(true);

    await vi.advanceTimersByTimeAsync(2000);
    await Promise.resolve();

    expect(mocks.generatePixarCharacter).toHaveBeenCalledTimes(1);
    expect(isImageGenerating(22)).toBe(false);
  });

  it("deduplicates an overlapping active worker", async () => {
    configureClaimableJob();
    let release: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    mocks.generatePixarCharacter.mockImplementation(
      () => new Promise((resolve) => {
        markStarted?.();
        release = () => resolve({ imageKey: "orders/22/generated/final.png", imageUrl: "https://storage.example/final.png" });
      })
    );

    const first = processImageGeneration(22);
    await started;
    expect(isImageGenerating(22)).toBe(true);

    await processImageGeneration(22);
    expect(mocks.generatePixarCharacter).toHaveBeenCalledTimes(1);

    release?.();
    await first;
    expect(isImageGenerating(22)).toBe(false);
  });

  it("reuses an existing generated key without resetting status and only delegates guarded video recovery", async () => {
    mocks.getOrderById.mockResolvedValue(order({
      status: "processing",
      generatedImageKey: "orders/22/generated/existing.png",
      storyApproved: true,
      videoKey: null,
    }));

    await processImageGeneration(22);

    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
    expect(mocks.scheduleVideoGeneration).toHaveBeenCalledWith(22);
  });

  it("does not schedule a new video for an image-ready order that already has a video key", async () => {
    mocks.getOrderById.mockResolvedValue(order({
      generatedImageKey: "orders/22/generated/existing.png",
      storyApproved: true,
      videoKey: "orders/22/video/story.mp4",
    }));

    await processImageGeneration(22);

    expect(mocks.scheduleVideoGeneration).not.toHaveBeenCalled();
  });

  it("allows stale processing recovery through the database claim", async () => {
    configureClaimableJob({ initial: {
      status: "processing",
      updatedAt: new Date(Date.now() - 31 * 60 * 1000),
    } });

    await processImageGeneration(22);

    expect(mocks.lt).toHaveBeenCalledWith("orders.updatedAt", expect.objectContaining({ text: "DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 30 MINUTE)" }));
    expect(mocks.generatePixarCharacter).toHaveBeenCalledTimes(1);
  });

  it("does not launch a provider request when the MySQL/Drizzle compare-and-set affects no rows", async () => {
    configureClaimableJob({ results: [{ affectedRows: 0 }] });

    await processImageGeneration(22);

    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
    expect(mocks.getOrderById).toHaveBeenCalledTimes(1);
  });

  it.each(["unpaid", "refunded"])("does not claim or generate for a %s order", async (paymentStatus) => {
    mocks.getOrderById.mockResolvedValue(order({ paymentStatus }));

    await processImageGeneration(22);

    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
  });

  it("persists only a safe Image error and never clears payment or generated fields after a failure", async () => {
    const sql = configureClaimableJob({ results: [{ affectedRows: 1 }, { affectedRows: 1 }] });
    mocks.generatePixarCharacter.mockRejectedValue(new Error("provider secret and private URL"));

    await processImageGeneration(22);

    expect(sql.set).toHaveBeenNthCalledWith(2, expect.objectContaining({
      status: "failed",
      errorMessage: "Image: generation failed. Please try again.",
    }));
    expect(JSON.stringify(sql.set.mock.calls)).not.toContain("provider secret");
    expect(JSON.stringify(sql.set.mock.calls)).not.toContain("generatedImageKey\":\"\"");
  });

  it("starts video only after the paid image is stored, story is approved, and no video key exists", async () => {
    configureClaimableJob({ updated: { storyApproved: true, videoKey: null } });

    await processImageGeneration(22);

    expect(mocks.scheduleVideoGeneration).toHaveBeenCalledWith(22);
  });

  it("recovers a genuinely assetless historical empty-key failure", async () => {
    const database = modelDatabase({ status: "failed", generatedImageKey: "", generatedImageUrl: "" });
    await processImageGeneration(22);
    expect(mocks.generatePixarCharacter).toHaveBeenCalledOnce();
    expect(database.state.generatedImageKey).toBe("orders/22/generated/final.png");
    expect(database.state.status).toBe("completed");
  });

  it.each([null, ""])("does not regenerate URL-only legacy paid images with key %s", async (generatedImageKey) => {
    mocks.getOrderById.mockResolvedValue(order({ status: "completed", generatedImageKey, generatedImageUrl: "https://legacy.invalid/paid.png" }));
    await processImageGeneration(22);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
    expect(mocks.scheduleVideoGeneration).not.toHaveBeenCalled();
  });

  it("checks URL absence in the atomic claim as well as the initial read", async () => {
    const database = modelDatabase({ status: "failed", generatedImageKey: "" });
    mocks.getOrderById.mockResolvedValueOnce(order({ status: "failed", generatedImageKey: "" }));
    database.state.generatedImageUrl = "https://legacy.invalid/raced.png";
    await processImageGeneration(22);
    expect(database.writes[0].affectedRows).toBe(0);
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
  });

  it("refreshes a stale lease to DB now and rejects a second process immediately", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T03:00:00.750Z"));
    const database = modelDatabase({ status: "processing", updatedAt: new Date("2026-12-08T01:00:00Z") });
    let release!: (value: unknown) => void;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    mocks.generatePixarCharacter.mockImplementation(() => new Promise(resolve => { release = resolve; started(); }));
    const first = processImageGeneration(22);
    await ready;
    expect(database.state.updatedAt.toISOString()).toBe("2026-12-08T03:00:00.000Z");
    vi.resetModules();
    const secondProcess = await import("./imageGenerationJob");
    await secondProcess.processImageGeneration(22);
    expect(mocks.generatePixarCharacter).toHaveBeenCalledOnce();
    expect(database.writes[1].affectedRows).toBe(0);
    release({ imageKey: "orders/22/generated/final.png", imageUrl: "https://metadata.invalid/final.png" });
    await first;
  });

  it("rejects stale completion and stale error writes after another worker acquires a different second fence", async () => {
    const database = modelDatabase();
    mocks.generatePixarCharacter.mockImplementation(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      database.state.errorMessage = "Video: preserve newer owner";
      return { imageKey: "obsolete.png", imageUrl: "https://metadata.invalid/obsolete.png" };
    });
    await processImageGeneration(22);
    expect(database.state.generatedImageKey).toBeNull();
    expect(database.writes.at(-1)?.affectedRows).toBe(0);
    mocks.generatePixarCharacter.mockImplementation(async () => {
      database.state.updatedAt = new Date(+database.state.updatedAt + 1000);
      throw new Error("old worker failed");
    });
    database.state.status = "failed";
    await processImageGeneration(22);
    expect(database.writes.at(-1)?.affectedRows).toBe(0);
    expect(database.state.status).toBe("processing");
    expect(database.state.errorMessage).toBe("Video: preserve newer owner");
  });

  it("keeps fences monotonic across same-second failure and reacquisition, preserving unrelated errors", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(claimTime);
    const database = modelDatabase({ updatedAt: claimTime });
    mocks.generatePixarCharacter.mockRejectedValueOnce(new Error("temporary failure"));
    await processImageGeneration(22);
    expect(database.state.updatedAt.toISOString()).toBe("2026-11-01T18:00:02.000Z");
    database.state.errorMessage = "Story: preserve this";
    await processImageGeneration(22);
    expect(database.state.updatedAt.toISOString()).toBe("2026-11-01T18:00:04.000Z");
    expect(database.state.errorMessage).toBe("Story: preserve this");
  });

  it("keeps the strict 30-minute stale boundary on the DB clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T03:00:00Z"));
    const database = modelDatabase({ status: "processing", updatedAt: new Date("2026-12-08T02:30:00Z") });
    await processImageGeneration(22);
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
    database.state.updatedAt = new Date("2026-12-08T02:29:59Z");
    await processImageGeneration(22);
    expect(mocks.generatePixarCharacter).toHaveBeenCalledOnce();
  });

  it("does not call the provider if the acquired database fence cannot be read", async () => {
    const database = configureClaimableJob();
    database.db.select.mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [] }) }) });
    await processImageGeneration(22);
    expect(mocks.generatePixarCharacter).not.toHaveBeenCalled();
    expect(database.set).toHaveBeenCalledTimes(1);
  });

  it("compiles the explicit fence expression as MySQL SQL, not an application timestamp or self-assignment", async () => {
    const actual = await vi.importActual<typeof import("drizzle-orm")>("drizzle-orm");
    const { MySqlDialect } = await import("drizzle-orm/mysql-core");
    mocks.sql.mockImplementation(actual.sql);
    const database = configureClaimableJob();
    await processImageGeneration(22);
    const query = new MySqlDialect().sqlToQuery(database.set.mock.calls[0][0].updatedAt);
    expect(query.sql).toBe("GREATEST(CURRENT_TIMESTAMP, DATE_ADD(?, INTERVAL 1 SECOND))");
    expect(query.params).toEqual(["orders.updatedAt"]);
    const completionQuery = new MySqlDialect().sqlToQuery(database.set.mock.calls[1][0].errorMessage);
    expect(completionQuery.sql).toContain("CASE WHEN");
  });
});
