import type { NativeImage } from "electron";

import { withScope } from "../../services/logger";
import { nativeOcrAvailable, nativeOcrBuffer } from "../../services/ocrServer";
import { loadSharp } from "../../services/sharpRuntime";
import { parseRivenCardJa, type JaRivenParse } from "./rivenScanTextJa";

const log = withScope("rivenScan");

// Windows OCR reads the card text at native size poorly, and which factor works
// varies by card: 3x returned nothing for a short card that 2x read.
const UPSCALE_FACTORS = [3, 2] as const;
const OCR_TIMEOUT_MS = 5000;

interface JapaneseRivenRead extends JaRivenParse {
  text: string;
}

const valued = (read: JapaneseRivenRead): number =>
  read.stats.filter((stat) => stat.value !== null).length;

/** The read that found more stats with values, then lost fewer lines; the earlier one wins a tie. */
export function bestJapaneseRead(reads: readonly JapaneseRivenRead[]): JapaneseRivenRead | null {
  let best: JapaneseRivenRead | null = null;
  for (const read of reads) {
    if (
      !best ||
      valued(read) > valued(best) ||
      (valued(read) === valued(best) &&
        (read.unclaimedValues < best.unclaimedValues ||
          (read.unclaimedValues === best.unclaimedValues && read.stats.length > best.stats.length)))
    ) {
      best = read;
    }
  }
  return best;
}

/** Null when Windows has no Japanese OCR to read with. */
export async function recognizeJapaneseRivenStats(
  statCrop: NativeImage,
): Promise<JapaneseRivenRead | null> {
  if (!nativeOcrAvailable) return null;
  const sharp = loadSharp();
  const { width } = statCrop.getSize();
  const png = statCrop.toPNG();
  const reads: JapaneseRivenRead[] = [];
  for (const factor of UPSCALE_FACTORS) {
    try {
      const scaled = await sharp(png)
        .resize({ width: width * factor, kernel: "lanczos3" })
        .grayscale()
        .negate()
        .png()
        .toBuffer();
      const text = await nativeOcrBuffer(scaled, OCR_TIMEOUT_MS, "ja");
      reads.push({ text, ...parseRivenCardJa(text) });
    } catch (err) {
      log.warn(`[RivenScan] Japanese OCR at ${factor}x failed:`, String(err));
    }
  }
  return bestJapaneseRead(reads);
}
