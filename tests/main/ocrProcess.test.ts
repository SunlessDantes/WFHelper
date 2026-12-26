import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const logs: Array<{ scope: string; level: string; args: unknown[] }> = [];
  class FakeProcess {
    handlers: Record<string, Array<(arg?: unknown) => void>> = {};
    posted: Array<{ id: number; task: string; args: unknown[] }> = [];
    kill = vi.fn(() => true);
    on(ev: string, cb: (...args: unknown[]) => void) {
      (this.handlers[ev] ??= []).push(cb);
      return this;
    }
    postMessage(m: unknown) {
      this.posted.push(m as { id: number; task: string; args: unknown[] });
    }
    emit(ev: string, arg?: unknown) {
      (this.handlers[ev] || []).forEach((cb) => cb(arg));
    }
  }
  return { logs, FakeProcess };
});

vi.mock("../../services/logger", () => ({
  withScope: (scope: string) => {
    const at =
      (level: string) =>
      (...args: unknown[]) =>
        h.logs.push({ scope, level, args });
    return { info: at("info"), warn: at("warn"), error: at("error"), debug: at("debug") };
  },
}));

import { createOcrProcessClient } from "../../services/ocrProcess";

type Fake = InstanceType<typeof h.FakeProcess>;

function makeClient(extra: Partial<Parameters<typeof createOcrProcessClient>[0]> = {}) {
  const processes: Fake[] = [];
  const client = createOcrProcessClient({
    spawn: () => {
      const proc = new h.FakeProcess();
      processes.push(proc);
      return proc;
    },
    ...extra,
  });
  return { client, processes };
}

const png = Buffer.from("png");

beforeEach(() => {
  h.logs.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ocrProcess client", () => {
  it("holds requests until the process has spawned, then answers by id", async () => {
    const { client, processes } = makeClient();
    const first = client.run("rewardStrip", png);
    const second = client.run("rewardStrip", png);
    expect(processes).toHaveLength(1);
    expect(processes[0].posted).toHaveLength(0);

    processes[0].emit("spawn");
    expect(processes[0].posted.map((m) => m.id)).toEqual([1, 2]);
    expect(processes[0].posted[0].task).toBe("rewardStrip");

    processes[0].emit("message", { type: "result", id: 2, result: { text: "b", rows: [] } });
    processes[0].emit("message", { type: "result", id: 1, result: { text: "a", rows: [] } });
    await expect(first).resolves.toEqual({ text: "a", rows: [] });
    await expect(second).resolves.toEqual({ text: "b", rows: [] });
  });

  it("rejects a task the worker reports as failed", async () => {
    const { client, processes } = makeClient();
    const read = client.run("rewardStrip", png);
    processes[0].emit("spawn");
    processes[0].emit("message", { type: "result", id: 1, error: "bad png" });
    await expect(read).rejects.toThrow("bad png");
  });

  it("replays worker log lines through the main logger", () => {
    const { client, processes } = makeClient();
    void client.run("warmup");
    processes[0].emit("message", {
      type: "log",
      scope: "rivenOcrOnnx",
      level: "info",
      args: ["model loaded"],
    });
    expect(h.logs).toContainEqual({ scope: "rivenOcrOnnx", level: "info", args: ["model loaded"] });
  });

  it("fails the reads in flight when the process dies and respawns on the next read", async () => {
    const { client, processes } = makeClient();
    const lost = client.run("rewardStrip", png);
    processes[0].emit("spawn");
    processes[0].emit("exit", 133);
    await expect(lost).rejects.toThrow("OCR process exited (code 133)");
    expect(h.logs.some((l) => l.level === "warn" && String(l.args[0]).includes("133"))).toBe(true);

    const next = client.run("rewardStrip", png);
    expect(processes).toHaveLength(2);
    processes[1].emit("spawn");
    processes[1].emit("message", { type: "result", id: 2, result: null });
    await expect(next).resolves.toBeNull();
  });

  it("turns OCR off after repeated exits inside the window", async () => {
    let clock = 0;
    const { client, processes } = makeClient({ maxExits: 2, exitWindowMs: 1000, now: () => clock });
    for (let i = 0; i < 2; i++) {
      const read = client.run("rewardStrip", png);
      processes[i].emit("exit", 5);
      await expect(read).rejects.toThrow();
      clock += 100;
    }
    await expect(client.run("rewardStrip", png)).rejects.toThrow("off after repeated exits");
    expect(processes).toHaveLength(2);
  });

  it("forgets exits older than the window", async () => {
    let clock = 0;
    const { client, processes } = makeClient({ maxExits: 2, exitWindowMs: 1000, now: () => clock });
    const first = client.run("rewardStrip", png);
    processes[0].emit("exit", 5);
    await expect(first).rejects.toThrow();
    clock += 5000;
    const second = client.run("rewardStrip", png);
    processes[1].emit("exit", 5);
    await expect(second).rejects.toThrow("exited");

    void client.run("rewardStrip", png);
    expect(processes).toHaveLength(3);
  });

  it("times out a wedged read and replaces the process", async () => {
    vi.useFakeTimers();
    const { client, processes } = makeClient({ timeoutMs: 50 });
    const read = client.run("rewardStrip", png);
    processes[0].emit("spawn");
    vi.advanceTimersByTime(60);
    await expect(read).rejects.toThrow("timed out");
    expect(processes[0].kill).toHaveBeenCalled();
  });

  it("stop kills the process and fails what is pending without counting an exit", async () => {
    const { client, processes } = makeClient({ maxExits: 1 });
    const read = client.run("rewardStrip", png);
    client.stop();
    await expect(read).rejects.toThrow("stopped");
    expect(processes[0].kill).toHaveBeenCalled();
    processes[0].emit("exit", 0);

    void client.run("rewardStrip", png);
    expect(processes).toHaveLength(2);
  });
});
