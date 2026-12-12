import { z } from "zod";

/**
 * Content language (P2.4). One setting per workspace; it changes what the local
 * model writes (course plans, lessons, scripts), never the interface language and
 * never the language of a source that is quoted verbatim.
 */

export const ContentLanguage = z.enum(["en", "es", "fr", "de", "pt", "it", "nl", "pl", "tr", "ru", "hi", "ar", "ja", "zh", "ko"]);
export type ContentLanguage = z.infer<typeof ContentLanguage>;

export const CONTENT_LANGUAGES: { code: ContentLanguage; label: string }[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "nl", label: "Dutch" },
  { code: "pl", label: "Polish" },
  { code: "tr", label: "Turkish" },
  { code: "ru", label: "Russian" },
  { code: "hi", label: "Hindi" },
  { code: "ar", label: "Arabic" },
  { code: "ja", label: "Japanese" },
  { code: "zh", label: "Chinese" },
  { code: "ko", label: "Korean" },
];

export const DEFAULT_CONTENT_LANGUAGE: ContentLanguage = "en";

export function languageLabel(code: ContentLanguage): string {
  return CONTENT_LANGUAGES.find((l) => l.code === code)?.label ?? "English";
}

/**
 * Instruction appended to a generation prompt. Quoted source text is explicitly
 * exempt: translating a verbatim excerpt would make a citation false.
 */
export function languageDirective(code: ContentLanguage): string {
  const label = languageLabel(code);
  return `Write every generated title, objective, explanation, question and narration in ${label}. Quote source passages exactly as they appear, without translating them.`;
}
