import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  userData: "",
  scan: vi.fn(),
  pid: vi.fn(),
  get: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => h.userData, isPackaged: false },
}));
vi.mock("node:https", () => ({ default: { get: h.get }, get: h.get }));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("../../services/gameMemoryAuthz", () => ({
  readGameAuthz: h.scan,
  findWarframePid: h.pid,
}));
vi.mock("../../services/gameMemoryWin", () => ({
  readGameAuthzWin: vi.fn(),
  gameMemoryDisabled: () => false,
}));
vi.mock("../../services/eeLogPath", () => ({ resolveEeLogPath: () => null }));
vi.mock("../../services/codexProfile", () => ({
  noteAuthz: vi.fn(),
  noteInventorySnapshot: vi.fn(),
}));
vi.mock("../../services/warframeStatus", () => ({
  getWarframeProcessState: () => true,
  isWarframeRunningCached: () => true,
}));

type Runner = typeof import("../../services/apiHelperRunner");

const realPlatform = process.platform;
const AUTHZ_A = `?accountId=${"a".repeat(24)}&nonce=111`;
h.userData = fs.mkdtempSync(path.join(os.tmpdir(), "wfh-authz-cache-"));
let runner: Runner;

/** Queue the next inventory responses; each entry answers one https.get. */
function respondWith(...statuses: number[]): void {
  for (const status of statuses) {
    h.get.mockImplementationOnce(
      (_url: string, _opts: unknown, cb: (res: EventEmitter) => void) => {
        const res = Object.assign(new EventEmitter(), { statusCode: status, headers: {} });
        const req = Object.assign(new EventEmitter(), { setTimeout: vi.fn(), destroy: vi.fn() });
        queueMicrotask(() => {
          cb(res);
          if (status === 200) res.emit("data", Buffer.from("{}"));
          res.emit("end");
        });
        return req;
      },
    );
  }
}

function fetchedUrls(): string[] {
  return h.get.mock.calls.map(([url]) => String(url));
}

beforeEach(async () => {
  Object.defineProperty(process, "platform", { value: "linux", configurable: true });
  vi.resetModules();
  vi.clearAllMocks();
  h.pid.mockReturnValue(100);
  runner = await import("../../services/apiHelperRunner");
});

afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
});

afterAll(() => {
  fs.rmSync(h.userData, { recursive: true, force: true });
});

describe("linux authz cache", () => {
  it("reuses the last good authz when the memory scan finds nothing", async () => {
    h.scan.mockResolvedValueOnce({ authz: AUTHZ_A, reason: "ok-3x" });
    respondWith(200);
    await expect(runner.runOnce()).resolves.toBe(true);

    h.scan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
    respondWith(200);
    await expect(runner.runOnce()).resolves.toBe(true);

    expect(fetchedUrls()).toHaveLength(2);
    expect(fetchedUrls()[1]).toContain(AUTHZ_A);
    expect(runner.getStatus()).toMatchObject({ lastRunOk: true, lastRunReason: null });
  });

  it("drops the cache on 401/403 and classifies the run like a missing auth", async () => {
    h.scan.mockResolvedValueOnce({ authz: AUTHZ_A, reason: "ok-3x" });
    respondWith(200);
    await runner.runOnce();

    h.scan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
    respondWith(401, 401);
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(runner.getStatus().lastRunReason).toBe("not-logged-in");

    const before = h.get.mock.calls.length;
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(h.get.mock.calls.length).toBe(before);
  });

  it("treats 401 on one host plus 500 on the other as an auth rejection", async () => {
    h.scan.mockResolvedValueOnce({ authz: AUTHZ_A, reason: "ok-3x" });
    respondWith(200);
    await runner.runOnce();

    h.scan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
    respondWith(401, 500);
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(runner.getStatus().lastRunReason).toBe("not-logged-in");
  });

  it("keeps the cache and reports a plain error on non-auth failures", async () => {
    h.scan.mockResolvedValueOnce({ authz: AUTHZ_A, reason: "ok-3x" });
    respondWith(200);
    await runner.runOnce();

    h.scan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
    respondWith(500, 500);
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(runner.getStatus().lastRunReason).toBe("error");

    respondWith(200);
    await expect(runner.runOnce()).resolves.toBe(true);
  });

  it("does not reuse the cache after the game PID changes", async () => {
    h.scan.mockResolvedValueOnce({ authz: AUTHZ_A, reason: "ok-3x" });
    respondWith(200);
    await runner.runOnce();

    h.pid.mockReturnValue(200);
    h.scan.mockResolvedValue({ authz: null, reason: "crumbs-not-found" });
    const before = h.get.mock.calls.length;
    await expect(runner.runOnce()).resolves.toBe(false);
    expect(h.get.mock.calls.length).toBe(before);
    expect(runner.getStatus().lastRunReason).toBe("not-logged-in");
  });
});
