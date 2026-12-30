/** Front door for sharp and ONNX OCR. In the Linux main process the work goes to
 * a utility process (ocrWorker.ts), so a native crash there costs one read
 * instead of the whole app. Everywhere else the tasks run in-process as before. */

import path from "node:path";

import { withScope, type ForwardedLogLine } from "./logger";
import {
  ocrTasks,
  type OcrTaskName,
  type OcrTasks,
  type RawRgba,
  type WeaponLabelPrep,
} from "./ocrTasks";
import { sharpBlockedHere } from "./sharpRuntime";

const log = withScope("ocrProcess");
const workerScopes = new Map<string, ReturnType<typeof withScope>>();

type TaskArgs<T extends OcrTaskName> = Parameters<OcrTasks[T]>;
type TaskResult<T extends OcrTaskName> = Awaited<ReturnType<OcrTasks[T]>>;

interface OcrChildProcess {
  postMessage: (message: unknown) => void;
  kill: () => boolean;
  on: (event: string, listener: (...args: unknown[]) => void) => OcrChildProcess;
}

interface OcrProcessClient {
  run: <T extends OcrTaskName>(task: T, ...args: TaskArgs<T>) => Promise<TaskResult<T>>;
  stop: () => void;
}

interface PendingRead {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

// A cold first read loads the ~10 MB recognizer, well under this.
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_EXITS = 3;
const EXIT_WINDOW_MS = 10 * 60_000;

export function createOcrProcessClient(options: {
  spawn: () => OcrChildProcess;
  timeoutMs?: number;
  maxExits?: number;
  exitWindowMs?: number;
  now?: () => number;
}): OcrProcessClient {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const maxExits = options.maxExits ?? MAX_EXITS;
  const exitWindowMs = options.exitWindowMs ?? EXIT_WINDOW_MS;
  const now = options.now ?? Date.now;

  const pending = new Map<number, PendingRead>();
  const exits: number[] = [];
  let child: OcrChildProcess | null = null;
  let outbox: unknown[] | null = null;
  let nextId = 0;
  let disabled = false;

  function failAll(reason: string): void {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }

  function onMessage(value: unknown): void {
    const m = value as Partial<Omit<ForwardedLogLine, "type">> & {
      type?: string;
      id?: number;
      result?: unknown;
      error?: string;
    };
    if (m?.type === "log" && m.scope && m.level) {
      let scoped = workerScopes.get(m.scope);
      if (!scoped) workerScopes.set(m.scope, (scoped = withScope(m.scope)));
      scoped[m.level](...(m.args ?? []));
      return;
    }
    if (m?.type !== "result" || typeof m.id !== "number") return;
    const entry = pending.get(m.id);
    if (!entry) return;
    pending.delete(m.id);
    clearTimeout(entry.timer);
    if (typeof m.error === "string") entry.reject(new Error(m.error));
    else entry.resolve(m.result);
  }

  function onExit(proc: OcrChildProcess, code: unknown): void {
    if (child !== proc) return;
    child = null;
    outbox = null;
    const at = now();
    exits.push(at);
    while (exits.length > 0 && exits[0] < at - exitWindowMs) exits.shift();
    log.warn(
      `[OcrProcess] OCR process exited (code ${String(code)}), ${pending.size} read(s) lost`,
    );
    failAll(`OCR process exited (code ${String(code)})`);
    if (exits.length >= maxExits) {
      disabled = true;
      log.warn(
        `[OcrProcess] ${exits.length} exits within ${Math.round(exitWindowMs / 60_000)} min; ` +
          "OCR is off until WFHelper restarts",
      );
    }
  }

  function start(): OcrChildProcess {
    const proc = options.spawn();
    child = proc;
    outbox = [];
    proc.on("spawn", () => {
      if (child !== proc || !outbox) return;
      for (const message of outbox) proc.postMessage(message);
      outbox = null;
    });
    proc.on("message", onMessage);
    proc.on("exit", (code) => onExit(proc, code));
    return proc;
  }

  function send(message: unknown): void {
    if (outbox) outbox.push(message);
    else child?.postMessage(message);
  }

  function run<T extends OcrTaskName>(task: T, ...args: TaskArgs<T>): Promise<TaskResult<T>> {
    if (disabled) return Promise.reject(new Error("OCR process is off after repeated exits"));
    try {
      if (!child) start();
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    const id = ++nextId;
    return new Promise<TaskResult<T>>((resolve, reject) => {
      // A wedged process would stall every later read; replace it.
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        reject(new Error(`OCR task ${task} timed out after ${timeoutMs}ms`));
        child?.kill();
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      send({ id, task, args });
    });
  }

  function stop(): void {
    const proc = child;
    child = null;
    outbox = null;
    failAll("OCR process stopped");
    proc?.kill();
  }

  return { run, stop };
}

let defaultClient: OcrProcessClient | null = null;

function spawnOcrWorker(): OcrChildProcess {
  const { utilityProcess } = require("electron") as typeof import("electron");
  return utilityProcess.fork(path.join(__dirname, "ocrWorker.js"), [], {
    serviceName: "WFHelper OCR",
    stdio: "ignore",
  }) as unknown as OcrChildProcess;
}

function runOcrTask<T extends OcrTaskName>(task: T, ...args: TaskArgs<T>): Promise<TaskResult<T>> {
  if (!sharpBlockedHere()) {
    const local = ocrTasks[task] as (...taskArgs: TaskArgs<T>) => Promise<TaskResult<T>>;
    return local(...args);
  }
  defaultClient ??= createOcrProcessClient({ spawn: spawnOcrWorker });
  return defaultClient.run(task, ...args);
}

// Buffers come back from the utility process as plain Uint8Arrays.
function asBuffer(data: Uint8Array): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

/** Read a reward title-strip PNG. Null when unavailable, illegible or the OCR process failed. */
export async function recognizeRewardStrip(png: Buffer): Promise<TaskResult<"rewardStrip">> {
  try {
    return await runOcrTask("rewardStrip", png);
  } catch (err) {
    log.warn("[OcrProcess] reward strip read failed:", String(err));
    return null;
  }
}

/** Load the recognizer before the first scan needs it. */
export async function warmupOcr(): Promise<void> {
  try {
    await runOcrTask("warmup");
  } catch (err) {
    log.warn("[OcrProcess] warmup failed:", String(err));
  }
}

export function recognizeRivenStatArea(
  png: Buffer,
  width: number,
  height: number,
  upscaleFactor: number,
): Promise<TaskResult<"rivenStatArea">> {
  return runOcrTask("rivenStatArea", png, width, height, upscaleFactor);
}

export async function rivenStatAreaRgba(
  png: Buffer,
  width: number,
  height: number,
  upscaleFactor: number,
): Promise<RawRgba> {
  const rgba = await runOcrTask("rivenStatAreaRgba", png, width, height, upscaleFactor);
  return { ...rgba, data: asBuffer(rgba.data) };
}

export function readWeaponLabelStrip(
  png: Buffer,
  prep: WeaponLabelPrep,
): Promise<TaskResult<"weaponLabelStrip">> {
  return runOcrTask("weaponLabelStrip", png, prep);
}

export function recognizeCaptionCrop(
  png: Buffer,
  width: number,
  height: number,
  upscale: number,
): Promise<TaskResult<"captionBand">> {
  return runOcrTask("captionBand", png, width, height, upscale);
}

export function stopOcrProcess(): void {
  defaultClient?.stop();
}
