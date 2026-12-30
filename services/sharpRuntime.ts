import os from "node:os";

import type sharpNs from "sharp";

// libvips sizes its pool from the CPU count: a 12-core machine had 23 libvips
// worker threads alive during one reward scan, beside ONNX and the OCR server.
const MAX_SHARP_CONCURRENCY = 4;

let configured = false;

export function sharpConcurrencyTarget(cpuCount = os.cpus().length): number {
  const half = Math.floor((Number.isFinite(cpuCount) ? cpuCount : 1) / 2);
  return Math.max(1, Math.min(MAX_SHARP_CONCURRENCY, half));
}

/** sharp's bundled glib clashes with the system glib in Electron's Linux main
 * process and crashes it natively; that work belongs in the OCR process. */
export function sharpBlockedHere(
  platform: NodeJS.Platform = process.platform,
  processType: string | undefined = process.type,
): boolean {
  return platform === "linux" && processType === "browser";
}

export function loadSharp(): typeof sharpNs {
  if (sharpBlockedHere()) {
    throw new Error("sharp must not load in the Linux main process; use ocrProcess");
  }
  const sharp: typeof sharpNs = require("sharp");
  if (!configured) {
    configured = true;
    try {
      sharp.concurrency(sharpConcurrencyTarget());
    } catch {
      // an older binding without concurrency() still works, just unbounded
    }
  }
  return sharp;
}
