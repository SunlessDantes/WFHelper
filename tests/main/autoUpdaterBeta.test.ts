import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  updater: {
    allowPrerelease: false,
    autoDownload: true,
    autoInstallOnAppQuit: true,
    logger: null as unknown,
    on: vi.fn(),
    checkForUpdates: vi.fn(async () => null),
  },
}));

vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("electron-updater", () => ({ autoUpdater: state.updater }));
vi.mock("electron-log/main", () => ({}));
vi.mock("node:fs", () => ({
  default: { existsSync: () => true, readFileSync: () => "provider: generic\n" },
}));
vi.mock("../../services/appLifecycle", () => ({ markQuitting: vi.fn() }));
vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const fakeWindow = {
  isDestroyed: () => false,
  webContents: { once: vi.fn(), send: vi.fn() },
} as unknown as import("electron").BrowserWindow;

async function loadUpdater() {
  vi.resetModules();
  (process as { resourcesPath?: string }).resourcesPath = "D:/fixture";
  return import("../../services/autoUpdater");
}

describe("beta updates setting", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.updater.allowPrerelease = false;
    state.updater.checkForUpdates.mockClear();
  });

  it("leaves prereleases off by default", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);
    expect(state.updater.allowPrerelease).toBe(false);
  });

  it("applies a saved opt-in at startup without an extra check", async () => {
    const updater = await loadUpdater();
    updater.setBetaUpdatesEnabled(true);
    updater.initialize(fakeWindow);
    expect(state.updater.allowPrerelease).toBe(true);
    expect(state.updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("re-checks the feed when the player flips the setting", async () => {
    const updater = await loadUpdater();
    updater.initialize(fakeWindow);

    updater.setBetaUpdatesEnabled(true);
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1));
    expect(state.updater.allowPrerelease).toBe(true);

    // Saving other settings resends the same value: no new check.
    updater.setBetaUpdatesEnabled(true);
    await Promise.resolve();
    expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(1);

    updater.setBetaUpdatesEnabled(false);
    await vi.waitFor(() => expect(state.updater.checkForUpdates).toHaveBeenCalledTimes(2));
    expect(state.updater.allowPrerelease).toBe(false);
  });
});
