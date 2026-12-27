import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const s3 = vi.hoisted(() => {
  type StoredObject = { bytes: Buffer; eTag: string };
  type RequestRecord = {
    command: { input: Record<string, unknown>; kind: "get" | "put" };
    options: { abortSignal?: AbortSignal } | undefined;
  };

  const state = {
    objects: new Map<string, StoredObject>(),
    getErrors: new Map<string, unknown[]>(),
    putErrors: new Map<string, unknown[]>(),
    requests: [] as RequestRecord[],
    clients: [] as Array<{ config: unknown; destroyed: boolean }>,
    revision: 0,
  };

  class GetObjectCommand {
    readonly kind = "get" as const;
    constructor(readonly input: Record<string, unknown>) {}
  }

  class PutObjectCommand {
    readonly kind = "put" as const;
    constructor(readonly input: Record<string, unknown>) {}
  }

  const conditionalError = () => {
    const error = new Error("Precondition failed") as Error & {
      name: string;
      $metadata: { httpStatusCode: number };
    };
    error.name = "PreconditionFailed";
    error.$metadata = { httpStatusCode: 412 };
    return error;
  };

  class S3Client {
    destroyed = false;

    constructor(readonly config: unknown) {
      state.clients.push(this);
    }

    async send(
      command: GetObjectCommand | PutObjectCommand,
      options?: { abortSignal?: AbortSignal }
    ): Promise<{ Body?: { transformToByteArray: () => Promise<Uint8Array> }; ContentLength?: number; ETag?: string }> {
      state.requests.push({ command, options });
      const key = String(command.input.Key);
      const queuedErrors = command.kind === "get" ? state.getErrors.get(key) : state.putErrors.get(key);
      const queuedError = queuedErrors?.shift();
      if (queuedError) throw queuedError;

      if (command.kind === "get") {
        const stored = state.objects.get(key);
        if (!stored) {
          const error = new Error("No such key") as Error & { name: string };
          error.name = "NoSuchKey";
          throw error;
        }
        return {
          ETag: stored.eTag,
          ContentLength: stored.bytes.length,
          Body: {
            transformToByteArray: async () => new Uint8Array(stored.bytes),
          },
        };
      }

      const existing = state.objects.get(key);
      if (command.input.IfNoneMatch === "*" && existing) throw conditionalError();
      if (command.input.IfMatch && (!existing || command.input.IfMatch !== existing.eTag)) {
        throw conditionalError();
      }

      const body = command.input.Body;
      const bytes = Buffer.isBuffer(body)
        ? Buffer.from(body)
        : Buffer.from(body as Uint8Array);
      const eTag = `"mock-revision-${++state.revision}"`;
      state.objects.set(key, { bytes, eTag });
      return { ETag: eTag };
    }

    destroy() {
      this.destroyed = true;
    }
  }

  return { state, GetObjectCommand, PutObjectCommand, S3Client, conditionalError };
});

vi.mock("@aws-sdk/client-s3", () => ({
  GetObjectCommand: s3.GetObjectCommand,
  PutObjectCommand: s3.PutObjectCommand,
  S3Client: s3.S3Client,
}));

import {
  EXPERIENCE_CATALOG_KEY,
  ExperienceCatalogConflictError,
  ExperienceCatalogIntegrityError,
  getAdminExperienceCatalog,
  getOrderExperience,
  getPublicExperienceCatalog,
  musicSelectionSchema,
  resolveNewOrderExperience,
  saveExperienceTheme,
  saveOrderExperience,
  setExperienceThemePublished,
  themeImagePathSchema,
  themeDefinitionSchema,
  orderExperienceSnapshotSchema,
} from "./experienceCatalog";

import { MUSIC_PRESETS } from "../../shared/experienceCatalog";

const environmentNames = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "S3_REGION",
  "S3_BUCKET",
] as const;
const originalEnvironment = Object.fromEntries(
  environmentNames.map(name => [name, process.env[name]])
);

function resetS3(): void {
  s3.state.objects.clear();
  s3.state.getErrors.clear();
  s3.state.putErrors.clear();
  s3.state.requests.length = 0;
  s3.state.clients.length = 0;
  s3.state.revision = 0;
}

function setS3Error(
  kind: "get" | "put",
  key: string,
  error: unknown
): void {
  const store = kind === "get" ? s3.state.getErrors : s3.state.putErrors;
  store.set(key, [error]);
}

function storedJson(key: string): any {
  const stored = s3.state.objects.get(key);
  if (!stored) throw new Error(`Expected stored object ${key}`);
  return JSON.parse(stored.bytes.toString("utf8"));
}

function makeS3Error(name: string, status?: number): Error & { name: string; $metadata?: { httpStatusCode: number } } {
  const error = new Error(name) as Error & { name: string; $metadata?: { httpStatusCode: number } };
  error.name = name;
  if (status !== undefined) error.$metadata = { httpStatusCode: status };
  return error;
}

beforeEach(() => {
  resetS3();
  process.env.AWS_ACCESS_KEY_ID = "test-access-key";
  process.env.AWS_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.S3_REGION = "us-east-1";
  process.env.S3_BUCKET = "private-test-bucket";
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Live network is forbidden"); }));
});

afterAll(() => {
  for (const name of environmentNames) {
    const value = originalEnvironment[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  vi.unstubAllGlobals();
});

describe("experience catalog private S3 persistence", () => {
  it("seeds eight classics and four approved seasonal choices only after an explicit missing-object response", async () => {
    const publicCatalog = await getPublicExperienceCatalog();

    expect(publicCatalog.themes).toHaveLength(12);
    expect(publicCatalog.themes.map(theme => theme.title)).toEqual([
      "Adventure",
      "Fairy Tale",
      "Space Explorer",
      "Underwater World",
      "Superhero",
      "Dinosaur Land",
      "Pirate Treasure",
      "Enchanted Forest",
      "Santa's Missing Sleigh",
      "The Friendly Pumpkin Adventure",
      "Winter Wonderland Rescue",
      "Birthday Blastoff",
    ]);
    expect(publicCatalog.themes.every(theme => !("storySetting" in theme) && !("storyTone" in theme))).toBe(true);
    expect(publicCatalog.themes[0]).not.toHaveProperty("published");
    expect(publicCatalog.music.map(preset => preset.available)).toEqual([true, true, true, true, true]);

    const document = storedJson(EXPERIENCE_CATALOG_KEY);
    expect(document.themes).toHaveLength(12);
    expect(document.themes.every((theme: any) => theme.published && theme.imagePath.startsWith("/images/themes/"))).toBe(true);
    expect(document.themes.slice(8).map((theme: any) => theme.sortOrder)).toEqual([8, 9, 10, 11]);
    expect(document.themes[3]).toMatchObject({
      title: "Underwater World",
      storySetting: "An ocean adventure with colorful sea creatures, coral reefs, and hidden treasures",
      storyTone: "playful, colorful, and magical",
    });

    const seedPut = s3.state.requests.find(request => request.command.kind === "put");
    expect(seedPut?.command.input).toMatchObject({
      Bucket: "private-test-bucket",
      Key: EXPERIENCE_CATALOG_KEY,
      IfNoneMatch: "*",
      ContentType: "application/json; charset=utf-8",
    });
    expect(s3.state.clients.every(client => client.destroyed)).toBe(true);
    expect(s3.state.clients[0]?.config).toMatchObject({
      region: "us-east-1",
      credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" },
    });
    expect(s3.state.requests.every(request => request.options?.abortSignal instanceof AbortSignal)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never fills, republishes, or overwrites an existing owner-edited catalog", async () => {
    const initial = await getAdminExperienceCatalog();
    const existing = {
      version: 1,
      themes: [{ ...initial.themes[0], title: "Owner's private edit", published: false }, initial.themes[8]],
    };
    s3.state.objects.set(EXPERIENCE_CATALOG_KEY, {
      bytes: Buffer.from(JSON.stringify(existing)),
      eTag: '"owner-revision"',
    });
    s3.state.requests.length = 0;

    const publicCatalog = await getPublicExperienceCatalog();
    const adminCatalog = await getAdminExperienceCatalog();
    expect(publicCatalog.themes.map(theme => theme.id)).toEqual(["santa-sleigh"]);
    expect(adminCatalog.themes).toEqual(existing.themes);
    expect(adminCatalog.revision).toBe('"owner-revision"');
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);
  });

  it("does not seed or reset when the bucket is absent, access is denied, JSON is corrupt, or the request fails", async () => {
    const noSuchBucket = makeS3Error("NoSuchBucket", 404);
    setS3Error("get", EXPERIENCE_CATALOG_KEY, noSuchBucket);
    await expect(getPublicExperienceCatalog()).rejects.toBe(noSuchBucket);
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);

    resetS3();
    const accessDenied = makeS3Error("AccessDenied", 403);
    setS3Error("get", EXPERIENCE_CATALOG_KEY, accessDenied);
    await expect(getPublicExperienceCatalog()).rejects.toBe(accessDenied);
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);

    resetS3();
    s3.state.objects.set(EXPERIENCE_CATALOG_KEY, {
      bytes: Buffer.from("{not valid json", "utf8"),
      eTag: '"corrupt"',
    });
    await expect(getPublicExperienceCatalog()).rejects.toBeInstanceOf(ExperienceCatalogIntegrityError);
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);

    resetS3();
    const networkError = new Error("socket hang up");
    setS3Error("get", EXPERIENCE_CATALOG_KEY, networkError);
    await expect(getPublicExperienceCatalog()).rejects.toBe(networkError);
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);

    resetS3();
    s3.state.objects.set(EXPERIENCE_CATALOG_KEY, {
      bytes: Buffer.alloc(64 * 1024 + 1, 32),
      eTag: '"oversized"',
    });
    await expect(getPublicExperienceCatalog()).rejects.toBeInstanceOf(ExperienceCatalogIntegrityError);
    expect(s3.state.requests.filter(request => request.command.kind === "put")).toHaveLength(0);
  });

  it("uses opaque If-Match revisions and maps conditional write failures to explicit conflicts", async () => {
    const initial = await getAdminExperienceCatalog();
    const revisedTheme = { ...initial.themes[0], title: "Adventure Updated" };
    setS3Error("put", EXPERIENCE_CATALOG_KEY, s3.conditionalError());

    await expect(saveExperienceTheme(initial.revision, revisedTheme)).rejects.toBeInstanceOf(
      ExperienceCatalogConflictError
    );

    const updatePut = s3.state.requests.filter(request => request.command.kind === "put").at(-1);
    expect(updatePut?.command.input).toMatchObject({ IfMatch: initial.revision });
    await expect(saveExperienceTheme("stale-revision", revisedTheme)).rejects.toBeInstanceOf(
      ExperienceCatalogConflictError
    );
  });

  it("hides rather than deletes a theme and keeps private prompts out of subsequent public results", async () => {
    const initial = await getAdminExperienceCatalog();
    const updated = await setExperienceThemePublished(initial.revision, "pirate", false);
    const publicCatalog = await getPublicExperienceCatalog();

    expect(updated.themes.find(theme => theme.id === "pirate")).toMatchObject({ published: false });
    expect(publicCatalog.themes.map(theme => theme.id)).not.toContain("pirate");
    expect(storedJson(EXPERIENCE_CATALOG_KEY).themes.find((theme: any) => theme.id === "pirate")).toMatchObject({
      published: false,
      storySetting: "A swashbuckling voyage on the high seas searching for hidden treasure",
      storyTone: "adventurous, playful, and mysterious",
    });
    expect(publicCatalog.themes.every(theme => !("storySetting" in theme) && !("storyTone" in theme))).toBe(true);
  });

  it("writes immutable snapshots, returns defensive copies, and permits only true missing sidecars to use legacy null", async () => {
    const snapshot = await resolveNewOrderExperience("adventure");
    expect(snapshot.music).toMatchObject({
      id: "playful-adventure",
      label: "Playful Adventure",
      assetPath: "/audio/kidzrstarz/playful-adventure-v1.mp3",
    });
    await expect(resolveNewOrderExperience("adventure", "none")).resolves.toMatchObject({ music: null });
    const preset = MUSIC_PRESETS.find(item => item.id === "playful-adventure")!;
    const previous = preset.available;
    try {
      preset.available = false;
      await expect(resolveNewOrderExperience("adventure", "playful-adventure")).rejects.toThrow(
        "selected music preset is unavailable"
      );
    } finally {
      preset.available = previous;
    }
    const originalKey = "guest-example/originals/photo-original.jpg";

    await saveOrderExperience(originalKey, snapshot);
    snapshot.theme.title = "Mutated after write";
    const firstRead = await getOrderExperience({ originalImageKey: originalKey, storyTheme: "adventure" });
    expect(firstRead?.theme.title).toBe("Adventure");
    if (firstRead) firstRead.theme.title = "Mutated returned value";
    const secondRead = await getOrderExperience({ originalImageKey: originalKey, storyTheme: "adventure" });
    expect(secondRead?.theme.title).toBe("Adventure");

    await expect(saveOrderExperience(originalKey, snapshot)).rejects.toBeInstanceOf(
      ExperienceCatalogConflictError
    );

    await expect(
      getOrderExperience({ originalImageKey: "guest-example/originals/no-sidecar.jpg", storyTheme: "adventure" })
    ).resolves.toBeNull();

    const forbiddenKey = "guest-example/originals/forbidden.jpg";
    const denied = makeS3Error("AccessDenied", 403);
    setS3Error("get", `${forbiddenKey}.experience.json`, denied);
    await expect(getOrderExperience({ originalImageKey: forbiddenKey, storyTheme: "adventure" })).rejects.toBe(denied);

    const corruptKey = "guest-example/originals/corrupt.jpg";
    s3.state.objects.set(`${corruptKey}.experience.json`, {
      bytes: Buffer.from("{}", "utf8"),
      eTag: '"corrupt-sidecar"',
    });
    await expect(getOrderExperience({ originalImageKey: corruptKey, storyTheme: "adventure" })).rejects.toBeInstanceOf(
      ExperienceCatalogIntegrityError
    );
  });

  it("retains frozen bundled versions and labels without allowing external music", () => {
    expect(musicSelectionSchema.parse({ id: "playful-adventure", label: "An archived label", assetPath: "/audio/kidzrstarz/playful-adventure-v12.mp3", volume: 0.12 }).assetPath).toContain("-v12.mp3");
    expect(musicSelectionSchema.safeParse({ id: "playful-adventure", label: "Playful Adventure", assetPath: "https://example.invalid/music.mp3", volume: 0.12 }).success).toBe(false);
  });

  it("keeps explicit none distinct from an enabled theme default", async () => {
    const preset = MUSIC_PRESETS.find(item => item.id === "playful-adventure")!;
    const previous = preset.available;
    try {
      preset.available = true;
      expect((await resolveNewOrderExperience("adventure")).music?.id).toBe("playful-adventure");
      expect((await resolveNewOrderExperience("adventure", "none")).music).toBeNull();
    } finally {
      preset.available = previous;
    }
  });
});


describe("new narrator snapshots and project-controlled artwork", () => {
  it.each(["wrong", "personal/../playful", "Playful", "", null, 5])("rejects an invalid narrator selection before catalog reads or writes: %s", async id => {
    await expect(resolveNewOrderExperience("adventure", undefined, id as string)).rejects.toThrow("Narrator must be");
    expect(s3.state.requests).toHaveLength(0);
  });
  it("preserves omitted narrator settings in legacy sidecars without adopting a new voice", async () => {
    const legacy = await resolveNewOrderExperience("adventure");
    expect(legacy).not.toHaveProperty("narrator");
    expect(orderExperienceSnapshotSchema.parse(legacy)).not.toHaveProperty("narrator");
    const key = "legacy-narrator/originals/photo.jpg";
    await saveOrderExperience(key, legacy);
    const read = await getOrderExperience({ originalImageKey: key, storyTheme: "adventure" });
    expect(read).not.toHaveProperty("narrator");
  });
  it.each(["playful", "robot", "bedtime"])("freezes %s's recipe and returns fully defensive nested copies", async id => {
    const selected = await resolveNewOrderExperience("adventure", "none", id);
    expect(selected.narrator?.kind).toBe("stock");
    if (selected.narrator?.kind !== "stock") throw new Error("Expected stock narrator");
    const expected = structuredClone(selected.narrator);
    const key = `new-narrator-${id}/originals/photo.jpg`;
    await saveOrderExperience(key, selected);
    selected.narrator.recipe.voiceSettings.stability = 0.7;
    selected.narrator.recipe.effect.version = "none-v1";
    if (selected.narrator.recipe.version === 1) selected.narrator.recipe.voiceId = "AAAAAAAAAAAAAAAAAAAA";
    const first = await getOrderExperience({ originalImageKey: key, storyTheme: "adventure" });
    expect(first?.narrator).toEqual(expected);
    if (first?.narrator?.kind !== "stock") throw new Error("Expected stock narrator");
    first.narrator.recipe.voiceSettings.similarity_boost = 0.99;
    first.narrator.recipe.effect.version = "none-v1";
    first.narrator.label = "Changed customer return value";
    expect((await getOrderExperience({ originalImageKey: key, storyTheme: "adventure" }))?.narrator).toEqual(expected);
    expect(storedJson(`${key}.experience.json`).narrator).toEqual(expected);
    await expect(saveOrderExperience(key, selected)).rejects.toBeInstanceOf(ExperienceCatalogConflictError);
  });
  it("refuses new personal-voice selections while legacy personal snapshots still parse without a recipe", async () => {
    await expect(resolveNewOrderExperience("adventure", "none", "personal")).rejects.toThrow(
      "Your own voice is no longer available. Please choose one of our storytellers."
    );
    const stock = await resolveNewOrderExperience("adventure", "none", "playful");
    if (stock.narrator?.kind !== "stock") throw new Error("Expected stock narrator");
    const legacyPersonal = {
      ...stock,
      narrator: { kind: "personal" as const, id: "personal" as const, label: "Your Personal Recording" },
    };
    expect(orderExperienceSnapshotSchema.safeParse(legacyPersonal).success).toBe(true);
    expect(orderExperienceSnapshotSchema.safeParse({ ...legacyPersonal, narrator: { ...legacyPersonal.narrator, recipe: stock.narrator.recipe } }).success).toBe(false);
    expect(orderExperienceSnapshotSchema.safeParse({ ...stock, narrator: { ...stock.narrator, id: "unknown" } }).success).toBe(false);
  });
  it("rejects malformed present narrator settings instead of treating them as a legacy order", async () => {
    const snapshot = await resolveNewOrderExperience("adventure", undefined, "robot");
    if (snapshot.narrator?.kind !== "stock") throw new Error("Expected stock narrator");
    snapshot.narrator.recipe.effect.version = "unknown-v1" as any;
    const key = "corrupt-narrator/originals/photo.jpg";
    s3.state.objects.set(`${key}.experience.json`, { bytes: Buffer.from(JSON.stringify(snapshot)), eTag: '"bad-narrator"' });
    await expect(getOrderExperience({ originalImageKey: key, storyTheme: "adventure" })).rejects.toBeInstanceOf(ExperienceCatalogIntegrityError);
  });
  it.each([
    "/images/themes/winter-wonderland.webp",
    "/manus-storage/async-images/project_A-b1/image-1.webp",
    "/manus-storage/async-images/project_A-b1/image-42.webp",
  ])("accepts the canonical project artwork path %s", path => {
    expect(themeImagePathSchema.parse(path)).toBe(path);
  });
  it.each([
    "https://evil.invalid/images/themes/santa.webp", "//evil.invalid/images/themes/santa.webp",
    "/images/themes/../santa.webp", "/images/themes/%2e%2e/santa.webp", "/images/themes/santa.webp?token=x",
    "/images/themes/santa.webp#x", "/images/themes/santa.webp\n", "/images/themes/Santa.webp",
    "/images/themes/santa.png", "/images/themes//santa.webp", "/images/themes/santa\\evil.webp",
    "/manus-storage/async-images/../image-1.webp", "/manus-storage/async-images/x/image-0.webp",
    "/manus-storage/async-images/x/image-01.webp", "/manus-storage/async-images/x/image-1.webp?secret=x",
    "/manus-storage/async-images/x/image-1.webp\n", "/manus-storage/async-images/x/y/image-1.webp",
    `/images/themes/${"a".repeat(256)}.webp`,
  ])("rejects unsafe or noncanonical artwork %s", path => {
    expect(themeImagePathSchema.safeParse(path).success).toBe(false);
  });
  it("keeps absent old artwork compatible and preserves approved artwork in public catalog projection", async () => {
    const catalog = await getAdminExperienceCatalog();
    const adventure = catalog.themes.find(theme => theme.id === "adventure")!;
    const { imagePath: _bundledArtwork, ...legacyAdventure } = adventure;
    expect(themeDefinitionSchema.parse(legacyAdventure)).not.toHaveProperty("imagePath");
    const legacyCatalog = await saveExperienceTheme(catalog.revision, legacyAdventure);
    expect((await getPublicExperienceCatalog()).themes.find(theme => theme.id === "adventure")).not.toHaveProperty("imagePath");
    const imagePath = "/manus-storage/async-images/owner-seasonal/image-1.webp";
    await saveExperienceTheme(legacyCatalog.revision, { ...legacyAdventure, imagePath });
    const publicAdventure = (await getPublicExperienceCatalog()).themes.find(theme => theme.id === "adventure");
    expect(publicAdventure?.imagePath).toBe(imagePath);
    expect(publicAdventure).not.toHaveProperty("storySetting");
    expect(publicAdventure).not.toHaveProperty("storyTone");
    const snapshot = await resolveNewOrderExperience("adventure");
    expect(snapshot.theme.imagePath).toBe(imagePath);
  });
  it("adds festive and birthday presets while retaining all three historical music IDs and paths", async () => {
    expect(MUSIC_PRESETS.map(preset => [preset.id, preset.assetPath])).toEqual([
      ["playful-adventure", "/audio/kidzrstarz/playful-adventure-v1.mp3"],
      ["magical-wonder", "/audio/kidzrstarz/magical-wonder-v1.mp3"],
      ["cozy-bedtime", "/audio/kidzrstarz/cozy-bedtime-v1.mp3"],
      ["festive-sparkle", "/audio/kidzrstarz/festive-sparkle-v1.mp3"],
      ["birthday-bounce", "/audio/kidzrstarz/birthday-bounce-v1.mp3"],
    ]);
    expect((await resolveNewOrderExperience("adventure", "festive-sparkle")).music?.assetPath).toBe("/audio/kidzrstarz/festive-sparkle-v1.mp3");
    expect((await resolveNewOrderExperience("adventure", "birthday-bounce")).music?.assetPath).toBe("/audio/kidzrstarz/birthday-bounce-v1.mp3");
    expect((await resolveNewOrderExperience("adventure", "none")).music).toBeNull();
  });
});
