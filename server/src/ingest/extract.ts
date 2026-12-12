import { readZip, entriesMatching } from "./zip.js";

/** Decode the XML/HTML entities that actually appear in extracted documents. */
export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&");
}

function tidy(text: string): string {
  return text
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Word: paragraphs are `<w:p>`, runs of text are `<w:t>`. */
export function docxXmlToText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n\n")
    .replace(/<[^>]+>/g, "");
  return tidy(decodeEntities(withBreaks));
}

/** Slides: paragraphs are `<a:p>`, runs are `<a:t>`; order is numeric (slide2 < slide10). */
export function pptxSlidesToText(slides: { name: string; xml: string }[]): string {
  return slides
    .map(({ name, xml }, i) => {
      const body = tidy(decodeEntities(xml.replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, "")));
      return `Slide ${i + 1} (${name.split("/").pop() ?? ""})\n${body}`;
    })
    .filter((s) => s.trim().length > 0)
    .join("\n\n");
}

export function docxToText(buf: Buffer): string {
  const zip = readZip(buf);
  const doc = zip.get("word/document.xml");
  if (!doc) throw new Error("This .docx has no document.xml — is it a valid Word file?");
  const text = docxXmlToText(doc.toString("utf8"));
  if (!text) throw new Error("No readable text in this .docx");
  return text;
}

export function pptxToText(buf: Buffer): string {
  const zip = readZip(buf);
  const slides = entriesMatching(zip, /^ppt\/slides\/slide\d+\.xml$/);
  if (slides.length === 0) throw new Error("This .pptx contains no slides");
  const text = pptxSlidesToText(slides.map((s) => ({ name: s.name, xml: s.buf.toString("utf8") })));
  if (!text) throw new Error("No readable text in this .pptx");
  return text;
}

export function epubToText(buf: Buffer): string {
  const zip = readZip(buf);
  const container = zip.get("META-INF/container.xml")?.toString("utf8") ?? "";
  const opfPath = container.match(/full-path="([^"]+)"/)?.[1] ?? entriesMatching(zip, /\.opf$/)[0]?.name;
  if (!opfPath) throw new Error("This .epub has no package document");
  const opf = zip.get(opfPath)?.toString("utf8") ?? "";
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";

  const manifest = new Map<string, string>();
  for (const tag of opf.match(/<item\b[^>]*>/g) ?? []) {
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    const href = tag.match(/\bhref="([^"]+)"/)?.[1];
    const type = tag.match(/media-type="([^"]+)"/)?.[1] ?? "";
    if (id && href && /xhtml|html|xml/.test(type)) manifest.set(id, href);
  }
  const spineIds = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/g)].map((m) => m[1]!);

  const files: string[] = [];
  for (const id of spineIds) {
    const href = manifest.get(id);
    if (href) files.push(decodeURIComponent(baseDir + href));
  }
  if (files.length === 0) {
    for (const e of entriesMatching(zip, /\.x?html?$/)) files.push(e.name);
  }

  const chapters: string[] = [];
  let budget = 2_000_000;
  for (const name of files) {
    const entry = zip.get(name);
    if (!entry) continue;
    const text = htmlToText(entry.toString("utf8"));
    if (!text) continue;
    chapters.push(text.slice(0, Math.max(0, budget)));
    budget -= text.length;
    if (budget <= 0) break;
  }
  const text = tidy(chapters.join("\n\n"));
  if (!text) throw new Error("No readable text in this .epub");
  return text;
}

/** Strip markup from an HTML/XHTML document, keeping paragraph breaks. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return tidy(decodeEntities(text));
}

/** Which extractor handles a filename, or null when the type is unsupported. */
export function extractorFor(filename: string): "pdf" | "docx" | "pptx" | "epub" | "html" | "text" | null {
  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "pptx") return "pptx";
  if (ext === "epub") return "epub";
  if (ext === "html" || ext === "htm" || ext === "xhtml") return "html";
  if (["txt", "md", "markdown", "csv", "json", "rtf"].includes(ext)) return "text";
  return null;
}

/** Reject binary junk early with a message the UI can show. */
export function looksBinary(text: string): boolean {
  return text.includes("\u0000") || text.slice(0, 4000).split("").filter((c) => c.charCodeAt(0) < 9).length > 0;
}
