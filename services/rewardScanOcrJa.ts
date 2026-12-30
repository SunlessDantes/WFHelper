import { withScope } from "./logger";
import { nativeOcrAvailable, nativeOcrBuffer } from "./ocrServer";
import { recognizeRewardStripOnnx, rewardOcrOnnxAvailable } from "./rewardOcrOnnx";
import { loadSharp } from "./sharpRuntime";
import { matchRewardJa, type JaRewardEntry, type JaRewardMatch } from "./rewardScanTextJa";

const log = withScope("rewardScanner");

const JAPANESE_CHAR_G = /[ぁ-ゖァ-ヺー一-鿿]/g;
const MIN_JAPANESE_CHARS = 3;

// Windows OCR reads these small strips poorly at native size, and which factor works varies by
// card. Names also wrap to two lines, and the first pass often loses the second, so the two
// halves are read on their own as well.
const WHOLE_FACTORS = [2, 3] as const;
const BAND_FACTOR = 2;
const BAND_FRACTION = 0.58;

interface JapaneseSlotRead<T> {
  hit: JaRewardMatch<T> | null;
  /** The Windows Japanese OCR text of the whole strip, for the debug dump. */
  text: string;
  onnxText: string;
  ocrReads: number;
}

async function upscaled(png: Buffer, factor: number, top = 0, fraction = 1): Promise<Buffer> {
  const sharp = loadSharp();
  const { width = 0, height = 0 } = await sharp(png).metadata();
  const bandTop = Math.round(height * top);
  const bandHeight = Math.min(height - bandTop, Math.round(height * fraction));
  return sharp(png)
    .extract({ left: 0, top: bandTop, width, height: bandHeight })
    .resize({ width: width * factor, kernel: "lanczos3" })
    .png()
    .toBuffer();
}

async function ocrJapanese(png: Buffer, timeoutMs: number): Promise<string> {
  try {
    return (await nativeOcrBuffer(png, timeoutMs, "ja")).replace(/\s+/g, " ").trim();
  } catch (err) {
    log.warn("[RewardScanner] Japanese OCR pass failed:", String(err));
    return "";
  }
}

/**
 * Reads one reward-card title as Japanese. Null when this is not a Japanese card (or Windows
 * has no Japanese OCR), so the caller falls back to the English readers.
 */
export async function readJapaneseSlot<T>(
  cropPng: Buffer,
  table: readonly JaRewardEntry<T>[],
  timeoutMs: number,
): Promise<JapaneseSlotRead<T> | null> {
  if (!nativeOcrAvailable || table.length === 0) return null;

  const [wholeTexts, top, bottom, onnx] = await Promise.all([
    Promise.all(
      WHOLE_FACTORS.map(async (factor) => ocrJapanese(await upscaled(cropPng, factor), timeoutMs)),
    ),
    upscaled(cropPng, BAND_FACTOR, 0, BAND_FRACTION).then((png) => ocrJapanese(png, timeoutMs)),
    upscaled(cropPng, BAND_FACTOR, 1 - BAND_FRACTION, BAND_FRACTION).then((png) =>
      ocrJapanese(png, timeoutMs),
    ),
    rewardOcrOnnxAvailable() ? recognizeRewardStripOnnx(cropPng) : Promise.resolve(null),
  ]);

  const reads = [...wholeTexts, `${top} ${bottom}`.trim()];
  const onnxText = onnx?.text ?? "";
  const hit = matchRewardJa(table, { onnx: onnxText, reads });

  // Japanese OCR turns the noise on an English card into a stray glyph or two. A card is only
  // Japanese when it matched, or when some read carries a few real Japanese characters.
  const japaneseChars = Math.max(...reads.map((text) => text.match(JAPANESE_CHAR_G)?.length ?? 0));
  if (!hit && japaneseChars < MIN_JAPANESE_CHARS) return null;

  return {
    hit,
    text: wholeTexts[0] || reads[reads.length - 1],
    onnxText,
    ocrReads: WHOLE_FACTORS.length + 2 + (onnx ? 1 : 0),
  };
}
