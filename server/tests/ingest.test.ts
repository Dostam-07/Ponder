import { describe, it, expect } from "vitest";
import { readZip } from "../src/ingest/zip.js";
import { chunkText } from "../src/ingest/chunk.js";
import { docxToText, epubToText, htmlToText, pptxToText } from "../src/ingest/extract.js";
import { pickCaptionTrack, youtubeId } from "../src/ingest/youtube.js";
import { makeDocx, makeEpub, makePptx, makeZip } from "./zipFixture.js";

describe("zip reader", () => {
  it("reads stored and deflated members", () => {
    const zip = readZip(makeZip([{ name: "a.txt", data: "hello" }, { name: "dir/b.xml", data: "<x>1</x>" }]));
    expect(zip.get("a.txt")?.toString()).toBe("hello");
    expect(zip.get("dir/b.xml")?.toString()).toBe("<x>1</x>");
  });

  it("rejects something that is not a zip", () => {
    expect(() => readZip(Buffer.from("not a zip file at all, definitely not"))).toThrow(/zip/i);
  });
});

describe("document extraction", () => {
  it("reads Word paragraphs and decodes entities", () => {
    const text = docxToText(makeDocx(["Photosynthesis &amp; light", "Chlorophyll absorbs &lt;light&gt;"]));
    expect(text).toContain("Photosynthesis & light");
    expect(text).toContain("Chlorophyll absorbs <light>");
    expect(text.split("\n\n")).toHaveLength(2);
  });

  it("keeps slides in numeric order and labels them", () => {
    const text = pptxToText(makePptx([["Intro slide"], ["Second &amp; third"], ["Tenth slide"]]));
    expect(text).toContain("Slide 1");
    expect(text.indexOf("Intro slide")).toBeLessThan(text.indexOf("Second & third"));
    expect(text.indexOf("Second & third")).toBeLessThan(text.indexOf("Tenth slide"));
  });

  it("reads epub chapters in spine order", () => {
    const text = epubToText(
      makeEpub([
        { file: "ch1.xhtml", title: "One", body: "The first chapter." },
        { file: "ch2.xhtml", title: "Two", body: "The second chapter." },
      ]),
    );
    expect(text).toContain("One");
    expect(text.indexOf("The first chapter.")).toBeLessThan(text.indexOf("The second chapter."));
  });

  it("strips markup from HTML and keeps paragraph breaks", () => {
    const text = htmlToText("<h1>Title</h1><p>First line</p><p>Second &amp; last</p><script>x()</script>");
    expect(text).toBe("Title\nFirst line\nSecond & last");
  });
});

describe("chunking", () => {
  const article = Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1} explains one idea about photosynthesis in a sentence or two.`).join("\n\n");

  it("returns exact slices of the source and respects the size budget", () => {
    const chunks = chunkText(article, { maxChars: 320 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(360);
      expect(article.slice(c.start_char, c.end_char)).toContain(c.text.slice(0, 40));
    }
  });

  it("keeps a short source as one passage", () => {
    const chunks = chunkText("Only a sentence.", { maxChars: 500 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text).toBe("Only a sentence.");
  });

  it("does not lose the tail of a long document", () => {
    const chunks = chunkText(article, { maxChars: 400 });
    expect(chunks.at(-1)!.text).toContain("Paragraph 14");
  });
});

describe("youtube url parsing", () => {
  it("recognises the usual link shapes and rejects others", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://youtu.be/dQw4w9WgXcQ?t=10")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("prefers a manual English track over auto-generated", () => {
    const track = pickCaptionTrack([
      { baseUrl: "u1", languageCode: "de" },
      { baseUrl: "u2", languageCode: "en", kind: "asr" },
      { baseUrl: "u3", languageCode: "en" },
    ]);
    expect(track?.baseUrl).toBe("u3");
  });
});
