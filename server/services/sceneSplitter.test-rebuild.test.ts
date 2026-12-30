import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ invokeLLM: vi.fn() }));
vi.mock("../_core/llm", () => ({ invokeLLM: m.invokeLLM }));
import { sanitizeNarrationText, splitStoryIntoScenes } from "./sceneSplitter";

beforeEach(() => vi.clearAllMocks());

describe("scene narration text hygiene", () => {
  it.each([
    ["[giggle] Mia ran!", "Mia ran!"],
    ["Mia ran [laughs] fast.", "Mia ran fast."],
    ["*WHOOSH!* Mia zoomed.", "WHOOSH! Mia zoomed."],
    ["Mia grinned 😊 and ran!", "Mia grinned and ran!"],
    ["  “Look up there!”   Mia gasped.  ", "“Look up there!” Mia gasped."],
    ["Stray [ bracket here", "Stray bracket here"],
    ["[whispers]", "[whispers]"],
  ])("sanitizes %j", (input, expected) => {
    expect(sanitizeNarrationText(input)).toBe(expected);
  });

  it("sanitizes scene narration before it is saved while leaving illustrations untouched", async () => {
    m.invokeLLM.mockResolvedValue({
      choices: [{
        message: {
          content: JSON.stringify({
            scenes: [
              { sceneIndex: 0, sceneText: "[excited] “Look up there!” Mia gasped. *WHOOSH!*", illustrationPrompt: "A brave girl [with a red cape] looking up at stars" },
              { sceneIndex: 1, sceneText: "Mia grinned 😊 and ran on!", illustrationPrompt: "Mia running" },
            ],
          }),
        },
      }],
    });
    const scenes = await splitStoryIntoScenes("Mia looked up. “Look up there!” she gasped.", "Mia");
    expect(scenes[0].sceneText).toBe("“Look up there!” Mia gasped. WHOOSH!");
    expect(scenes[0].illustrationPrompt).toBe("A brave girl [with a red cape] looking up at stars");
    expect(scenes[1].sceneText).toBe("Mia grinned and ran on!");
  });

  it("asks the planner for lively read-aloud narration that keeps the story's punctuation", async () => {
    m.invokeLLM.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify({ scenes: [{ sceneIndex: 0, sceneText: "A scene.", illustrationPrompt: "p" }] }) } }],
    });
    await splitStoryIntoScenes("story", "Mia");
    const system = m.invokeLLM.mock.calls[0][0].messages[0].content as string;
    expect(system).toContain("never flatten lively text");
    expect(system).toContain("complete sentence");
    expect(system).toContain("The End");
    expect(system).toContain("no brackets");
  });
});
