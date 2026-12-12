import { describe, it, expect } from "vitest";
import { VideoScript } from "@canvas-learn/shared";
import { buildVtt, msToVtt, wrapText } from "../src/media/explainer.js";
import { groundScenes } from "../src/pipeline/videoScript.js";

const ANSWER =
  "Photosynthesis converts light energy into chemical energy. Chloroplasts contain chlorophyll, which absorbs light. The light reactions produce ATP and NADPH. The Calvin cycle fixes carbon dioxide into sugar.";

describe("explainer primitives", () => {
  it("wraps text on word boundaries and never exceeds the line cap", () => {
    const lines = wrapText("one two three four five six seven", 10, 2);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("one two");
    expect(lines[1]).toBe("three four");
  });

  it("does not split a word that is longer than the line", () => {
    expect(wrapText("supercalifragilistic", 8, 1)).toEqual(["supercalifragilistic"]);
  });

  it("formats WebVTT timestamps and cues", () => {
    expect(msToVtt(0)).toBe("00:00:00.000");
    expect(msToVtt(65_432)).toBe("00:01:05.432");
    const vtt = buildVtt([
      { index: 0, title: "A", start_ms: 0, end_ms: 1500, narration: "First line.", source_quote: "q", citations: [] },
      { index: 1, title: "B", start_ms: 1500, end_ms: 3000, narration: "Second line.", source_quote: "q", citations: [] },
    ]);
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("00:00:00.000 --> 00:00:01.500");
    expect(vtt).toContain("00:00:01.500 --> 00:00:03.000");
    expect(vtt).toContain("Second line.");
  });
});

describe("script grounding", () => {
  const base = VideoScript.parse({
    title: "Photosynthesis",
    scenes: [
      {
        title: "Light into chemical energy",
        narration: "Plants turn light into stored chemical energy.",
        bullets: ["Energy conversion"],
        source_quote: "Photosynthesis converts light energy into chemical energy.",
      },
      {
        title: "The two stages",
        narration: "Light reactions make ATP and NADPH; the Calvin cycle fixes carbon.",
        bullets: [],
        source_quote: "The light reactions produce ATP and NADPH.",
      },
      {
        title: "Invented",
        narration: "This scene invents something.",
        bullets: [],
        source_quote: "This sentence is not in the answer at all.",
      },
    ],
  });

  it("keeps a real verbatim quote and replaces a paraphrased one with a real sentence", () => {
    const grounded = groundScenes(base, ANSWER);
    expect(ANSWER).toContain(grounded.scenes[0]!.source_quote);
    expect(ANSWER).toContain(grounded.scenes[1]!.source_quote);
    // The invented quote is replaced by a sentence that actually exists.
    expect(ANSWER).toContain(grounded.scenes[2]!.source_quote);
    expect(grounded.scenes[2]!.source_quote).not.toContain("not in the answer");
  });

  it("picks the sentence closest to a paraphrased request", () => {
    const single = {
      ...base,
      scenes: [
        {
          title: "Calvin",
          narration: "n",
          bullets: [],
          source_quote: "Calvin cycle carbon fixation",
        },
      ],
    } as unknown as VideoScript;
    const grounded = groundScenes(single, ANSWER);
    expect(grounded.scenes[0]!.source_quote).toContain("Calvin cycle");
  });
});
