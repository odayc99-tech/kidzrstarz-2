import { invokeLLM } from "../_core/llm";

export interface StoryScene {
  sceneIndex: number;
  sceneText: string;
  illustrationPrompt: string;
}

/**
 * Keep narration text speakable. Eleven v4 reads bracketed text as native
 * audio tags, so stage directions and stray brackets are removed rather than
 * risking a rejected or oddly voiced narration; markdown asterisks and emoji
 * would be read aloud or skipped awkwardly. The story itself is untouched.
 */
const EMOJI_CODEPOINT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1f000, 0x1faff], // pictographs, faces, symbols, transport
  [0x2300, 0x23ff], // misc technical (watch, hourglass...)
  [0x2600, 0x27bf], // misc symbols and dingbats
  [0x2b00, 0x2bff], // stars and arrows
];

function isEmojiCodePoint(codePoint: number): boolean {
  return codePoint === 0xfe0f || codePoint === 0x200d
    || EMOJI_CODEPOINT_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
}

export function sanitizeNarrationText(text: string): string {
  const withoutTags = text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[\[\]]/g, " ")
    .replace(/\*+/g, "");
  const cleaned = Array.from(withoutTags)
    .filter(character => !isEmojiCodePoint(character.codePointAt(0) ?? 0))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || text.trim();
}

/**
 * Use LLM to split a story into 5 illustrated scenes.
 * Each scene gets narration text and an illustration prompt.
 * 
 * Character consistency is enforced by:
 * 1. Providing the canonical character description to the LLM
 * 2. Instructing the LLM to use ONLY scene-specific actions/settings in prompts
 * 3. The caller (videoGenerationJob) prepends the canonical description to each prompt
 * 
 * @param canonicalDescription - The exact character description extracted from the generated character image.
 *   This will be prepended to each illustration prompt by the caller, so the LLM should focus
 *   on scene-specific content (action, setting, mood, expression).
 */
export async function splitStoryIntoScenes(
  story: string,
  childName: string,
  childDescription?: string | null,
  canonicalDescription?: string
): Promise<StoryScene[]> {
  console.log(`[SceneSplitter] Splitting story into scenes for ${childName}`);

  // If we have a canonical description, tell the LLM to focus on scene-specific content
  // because we'll prepend the character description ourselves
  const characterGuidance = canonicalDescription
    ? `\nIMPORTANT: A canonical character description will be automatically prepended to each illustration prompt. 
Your illustrationPrompt should focus ONLY on the scene-specific content:
- What the character is DOING (action, pose, gesture)
- The character's EXPRESSION (happy, surprised, determined, etc.)
- The SETTING/BACKGROUND (forest, spaceship, underwater cave, etc.)
- The MOOD/LIGHTING (warm sunset, mysterious moonlight, bright cheerful, etc.)
- Any OTHER CHARACTERS or objects in the scene
- Style: "premium 3D cinematic animation style, vibrant colors, soft cinematic lighting, movie quality render"

Do NOT include character physical description (hair, eyes, skin, clothing) in the illustrationPrompt — that is handled separately.`
    : `\nEvery illustrationPrompt MUST begin with a detailed physical description of ${childName} (hair color, eye color, skin tone, clothing, build) that is IDENTICAL across all 5 scenes. After the character description, describe the specific scene.`;

  const response = await invokeLLM({
    messages: [
      {
        role: "system",
        content: `You are a children's storybook scene planner. Given a short children's story, split it into exactly 5 scenes for an animated storybook video.

For each scene, provide:
1. The narration text (1-3 sentences, read aloud to the child)
2. A detailed illustration prompt for generating a premium 3D cinematic animated image

Narration text rules (it is read aloud by an expressive storyteller):
- Keep the story's original words, dialogue and punctuation wherever possible. Keep exclamation marks, question marks, capitals, dashes and sound words exactly as written — never flatten lively text into calm narration.
- 1-3 sentences, about 15-40 words. Keep the five scenes balanced in length.
- Every scene must contain at least one full sentence of story narration — no scene may be a fragment or a title.
- Each scene's narration must end with a complete sentence (never stop mid-sentence, mid-quote, or on a colon or dash).
- The last scene's narration must end with the story's complete closing sentence.
- If the story includes a separate "The End" line, drop it — never give it its own scene.
- Plain text only: no emoji, no markdown, no brackets or stage directions.
${characterGuidance}`,
      },
      {
        role: "user",
        content: `Split this story about ${childName} into 5 scenes:

"${story}"

Return JSON array with exactly 5 scenes.`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "story_scenes",
        strict: true,
        schema: {
          type: "object",
          properties: {
            scenes: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  sceneIndex: { type: "integer", description: "Scene index starting from 0" },
                  sceneText: { type: "string", description: "Lively read-aloud narration text for this scene, keeping the story's dialogue, punctuation and sound words" },
                  illustrationPrompt: { type: "string", description: "Image generation prompt for this scene" },
                },
                required: ["sceneIndex", "sceneText", "illustrationPrompt"],
                additionalProperties: false,
              },
            },
          },
          required: ["scenes"],
          additionalProperties: false,
        },
      },
    },
  });

  const content = response.choices[0]?.message?.content;
  if (!content || typeof content !== "string") {
    throw new Error("LLM returned no content for scene splitting");
  }

  const parsed = JSON.parse(content);
  const scenes: StoryScene[] = parsed.scenes;

  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error("LLM returned invalid scenes array");
  }

  const speakableScenes: StoryScene[] = scenes.map(scene => ({
    ...scene,
    sceneText: typeof scene.sceneText === "string" ? sanitizeNarrationText(scene.sceneText) : scene.sceneText,
  }));

  console.log(`[SceneSplitter] Successfully split story into ${scenes.length} scenes`);
  return speakableScenes;
}
