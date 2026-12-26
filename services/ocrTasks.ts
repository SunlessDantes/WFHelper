/** The sharp and ONNX OCR steps the app runs. Arguments and results are plain
 * data, so ocrProcess.ts can run each task here or in the OCR utility process. */

import { recognizeRewardStripOnnx, warmupRewardStripOnnx } from "./rewardOcrOnnx";
import { recognizePaddleCrops, recognizeStatArea } from "./rivenOcrOnnx";
import { loadSharp } from "./sharpRuntime";

export interface RawRgba {
  data: Buffer;
  width: number;
  height: number;
}

export interface WeaponLabelPrep {
  /** Height scale for a lanczos resize; omitted keeps the source size. */
  scale?: number;
  clahe?: boolean;
  invert?: boolean;
}

/** Riven stat area as raw RGBA, upscaled when the crop is short. */
async function rivenStatAreaRgba(
  png: Buffer,
  width: number,
  height: number,
  upscaleFactor: number,
): Promise<RawRgba> {
  let pipeline = loadSharp()(png);
  if (upscaleFactor > 1) {
    pipeline = pipeline.resize(width * upscaleFactor, height * upscaleFactor, {
      kernel: "lanczos3",
    });
  }
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function rivenStatArea(png: Buffer, width: number, height: number, upscaleFactor: number) {
  const rgba = await rivenStatAreaRgba(png, width, height, upscaleFactor);
  return recognizeStatArea(rgba.data, rgba.width, rgba.height);
}

async function weaponLabelStrip(png: Buffer, prep: WeaponLabelPrep) {
  let normalized = png;
  if (prep.scale !== undefined || prep.clahe || prep.invert) {
    const sharp = loadSharp();
    let pipeline = sharp(png);
    if (prep.scale !== undefined) {
      const meta = await sharp(png).metadata();
      const height = Math.max(1, Math.round((meta.height ?? 1) * prep.scale));
      pipeline = pipeline.resize({ height, kernel: "lanczos3" });
    }
    // Equalization keeps low-luminance theme captions above the threshold.
    if (prep.clahe) pipeline = pipeline.grayscale().clahe({ width: 64, height: 64 });
    if (prep.invert) pipeline = pipeline.negate({ alpha: false });
    normalized = await pipeline.png().toBuffer();
  }
  return recognizeRewardStripOnnx(normalized);
}

async function captionBand(png: Buffer, width: number, height: number, upscale: number) {
  const { data, info } = await loadSharp()(png)
    .resize(width * upscale, height * upscale, { kernel: "lanczos3" })
    .normalise()
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return recognizePaddleCrops([{ data, width: info.width, height: info.height }]);
}

export const ocrTasks = {
  rewardStrip: (png: Buffer) => recognizeRewardStripOnnx(png),
  warmup: () => warmupRewardStripOnnx(),
  rivenStatAreaRgba,
  rivenStatArea,
  weaponLabelStrip,
  captionBand,
};

export type OcrTasks = typeof ocrTasks;
export type OcrTaskName = keyof OcrTasks;
