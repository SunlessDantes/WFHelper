// Windows OCR reads a client language only with that language's OCR feature
// installed. Without it every crop fails and the overlay blames the capture; one
// probe turns that into the "OCR unavailable" path, which tells the player what
// to install.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { normalizeErrorMessage } from "../../config/shared/errors";
import { withScope } from "../logger";
import { ocrLanguageName } from "../ocrLanguage";
import { rewardOcrLanguages } from "./koLocale";

const log = withScope("koOcr");

type Recognize = (
  input: string,
  accuracy?: number | null,
  preferredLangs?: string[] | null,
) => Promise<unknown>;

// 16x16 white PNG. The native addon takes a path; its buffer overload is unsafe.
const BLANK_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAAAAAA6mKC9AAAAD0lEQVR42mP4jwYYRrYAAID5/wGR6yAaAAAAAElFTkSuQmCC",
  "base64",
);

const probes = new Map<string, Promise<void>>();
let missing: { lang: string; reason: string } | null = null;

async function runProbe(recognize: Recognize, lang: string): Promise<void> {
  const file = path.join(os.tmpdir(), `wfhelper-ocr-probe-${lang}-${process.pid}.png`);
  const languageName = ocrLanguageName(lang);
  try {
    await fs.promises.writeFile(file, BLANK_PNG);
    let languageError: string;
    try {
      await recognize(file, null, [lang]);
      return;
    } catch (err) {
      languageError = normalizeErrorMessage(err, "unknown error");
    }
    // A default-language failure is the whole engine, already reported as such.
    try {
      await recognize(file, null, null);
    } catch {
      return;
    }
    const reason = `${languageName} OCR language is not installed (${languageError})`;
    missing = { lang, reason };
    log.warn(
      `${reason} - install ${languageName} with its optical character recognition feature ` +
        `(Windows Settings > Time & Language > Language), then restart WFHelper`,
    );
  } catch (err) {
    log.warn(
      `${languageName} OCR probe could not run:`,
      normalizeErrorMessage(err, "unknown error"),
    );
  } finally {
    await fs.promises.rm(file, { force: true }).catch(() => undefined);
  }
}

/** rewardOcrLanguages() for the native engine; checks once per language that it can read it. */
export function nativeRewardOcrLanguages(recognize: Recognize): string[] | null {
  const languages = rewardOcrLanguages();
  const lang = languages?.[0];
  if (lang && !probes.has(lang)) {
    probes.set(lang, runProbe(recognize, lang));
  }
  return languages;
}

/** Language for the PowerShell OCR fallbacks; null keeps their English default. */
export function powerShellRewardOcrLanguage(): string | null {
  return rewardOcrLanguages()?.[0] ?? null;
}

/** Why reward scans cannot work on this PC, or null. Restart re-probes. */
export function koreanOcrMissingReason(): string | null {
  const lang = rewardOcrLanguages()?.[0];
  return lang && missing?.lang === lang ? missing.reason : null;
}

export function settleKoreanOcrProbeForTest(): Promise<void> {
  const lang = rewardOcrLanguages()?.[0];
  return (lang && probes.get(lang)) || Promise.resolve();
}

export function resetKoreanOcrProbeForTest(): void {
  probes.clear();
  missing = null;
}
