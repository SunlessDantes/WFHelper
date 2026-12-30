// Windows.Media.Ocr reads one language at a time and Warframe prints item names in
// the client language, so the OCR language follows the game language setting.

import { getGameLocale } from "./gameLocale";

// Tags are the ones Windows names its OCR language packs by.
const OCR_TAGS: Readonly<Record<string, string>> = Object.freeze({
  en: "en",
  de: "de",
  es: "es",
  fr: "fr",
  it: "it",
  ja: "ja",
  ko: "ko",
  pl: "pl",
  pt: "pt-BR",
  ru: "ru",
  tc: "zh-Hant-TW",
  th: "th",
  tr: "tr",
  uk: "uk",
  zh: "zh-Hans-CN",
});

// Reward scans switch to a non-English OCR pack only for the client languages
// whose on-screen names the scan path was tuned for. Other locales keep the
// English pack and rely on localized name aliases, as before.
const REWARD_OCR_LOCALES: ReadonlySet<string> = new Set(["ko", "tr"]);

const OCR_LANGUAGE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  ko: "Korean",
  tr: "Turkish",
});

/** BCP-47 tag of the Windows OCR pack that reads a game locale; English when unknown. */
export function ocrLanguageTag(locale: string): string {
  return OCR_TAGS[locale] ?? "en";
}

/** OCR tag for reward scans, or null to keep the engine's English default. */
export function getRewardOcrLanguage(): string | null {
  const locale = getGameLocale();
  return REWARD_OCR_LOCALES.has(locale) ? ocrLanguageTag(locale) : null;
}

/** Player-facing name of an OCR language tag for diagnostics. */
export function ocrLanguageName(tag: string): string {
  return OCR_LANGUAGE_NAMES[tag] ?? tag;
}
