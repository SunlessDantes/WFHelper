/** Runs sharp and ONNX OCR away from the main process. On Linux, sharp's private
 * glib clashes with the system glib Electron loads, and the native crash that
 * follows would otherwise close the whole app (electron/electron#46323). */

import { ocrTasks, type OcrTaskName } from "./ocrTasks";

interface OcrRequest {
  id: number;
  task: OcrTaskName;
  args: unknown[];
}

const { parentPort } = process;

// Buffers arrive as plain Uint8Arrays after the structured clone.
function revive(value: unknown): unknown {
  if (value instanceof Uint8Array && !Buffer.isBuffer(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  return value;
}

parentPort.on("message", (event: { data: OcrRequest }) => {
  const { id, task, args } = event.data;
  const run = ocrTasks[task] as ((...taskArgs: unknown[]) => Promise<unknown>) | undefined;
  if (!run) {
    parentPort.postMessage({ type: "result", id, error: `unknown OCR task: ${String(task)}` });
    return;
  }
  run(...args.map(revive)).then(
    (result) => parentPort.postMessage({ type: "result", id, result }),
    (err: unknown) =>
      parentPort.postMessage({
        type: "result",
        id,
        error: err instanceof Error ? err.message : String(err),
      }),
  );
});
