import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeResizedBounds,
  createOverlayWindowsController,
  resizeOverlayWindowBy,
} from "../../ipc/overlay/windows";
import type {
  OverlaySavedWindowBounds,
  OverlaySettings,
  OverlayWindowKey,
} from "../../config/runtime/overlaySettings";

function createFakeLayer() {
  return {
    attach: vi.fn(),
    show: vi.fn(async () => true),
    hide: vi.fn(),
    isShowing: vi.fn(() => true),
    applyGeometry: vi.fn(),
    setInteractive: vi.fn(),
  };
}

function createResizableController(opts: {
  platform: typeof process.platform;
  nativeWayland?: boolean;
  webContentsId: number;
  overlayScale?: number;
  layer?: ReturnType<typeof createFakeLayer> | null;
}) {
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  };

  let bounds = { x: 200, y: 150, width: 500, height: 250 };
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const saved: Array<{ key: OverlayWindowKey; bounds: OverlaySavedWindowBounds }> = [];
  const ctx: {
    overlayWindow: import("electron").BrowserWindow | null;
    overlaySettings: OverlaySettings;
    overlayInteractiveMode: boolean;
  } = {
    overlayWindow: null,
    overlaySettings: {
      overlayScale: opts.overlayScale ?? 1,
      overlayWindowBounds: {
        reward: { x: 200, y: 150, width: 400, height: 200, displayId: "1" },
      },
    } as OverlaySettings,
    overlayInteractiveMode: true,
  };

  const emit = (event: string, ...args: unknown[]) => {
    for (const fn of handlers.get(event) ?? []) fn(...args);
  };

  class FakeBrowserWindow {
    webContents = {
      id: opts.webContentsId,
      on: vi.fn(),
      once: vi.fn(),
      send: vi.fn(),
      isLoadingMainFrame: () => false,
      isCrashed: () => false,
      setZoomFactor: vi.fn(),
      // Intentionally return 1 to simulate a fresh/rebuilt XWayland window before zoom applies.
      getZoomFactor: () => 1,
    };
    on = (event: string, fn: (...args: unknown[]) => void) => {
      const list = handlers.get(event) ?? [];
      list.push(fn);
      handlers.set(event, list);
    };
    once = this.on;
    loadFile = vi.fn(async () => {});
    getBounds = () => ({ ...bounds });
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      bounds = { ...next };
    });
    setPosition = vi.fn((x: number, y: number) => {
      bounds = { ...bounds, x, y };
    });
    isDestroyed = () => false;
    isVisible = () => true;
    isFocused = () => false;
    isFocusable = () => true;
    setFocusable = vi.fn();
    setAlwaysOnTop = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setTitle = vi.fn();
    moveTop = vi.fn();
    showInactive = vi.fn();
    hide = vi.fn();
    blur = vi.fn();
    destroy = vi.fn(() => emit("closed"));
  }

  const controller = createOverlayWindowsController({
    app: { getAppPath: () => "/app" } as unknown as typeof import("electron").app,
    BrowserWindow: FakeBrowserWindow as unknown as typeof import("electron").BrowserWindow,
    screen: {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      getCursorScreenPoint: () => ({ x: 960, y: 540 }),
      getDisplayNearestPoint: () => display,
      getDisplayMatching: () => display,
    } as unknown as typeof import("electron").screen,
    ctx,
    log: { warn: () => {}, info: () => {} },
    hardenBrowserWindowNavigation: () => {},
    overlayWindowFile: "/app/renderer/overlay.html",
    windowStateKey: "reward",
    platform: opts.platform,
    isNativeWayland: () => opts.nativeWayland === true,
    createPresentation: () => opts.layer ?? null,
    onWindowBoundsChanged: (key, next) => {
      saved.push({ key, bounds: next });
      ctx.overlaySettings = {
        ...ctx.overlaySettings,
        overlayWindowBounds: {
          ...ctx.overlaySettings.overlayWindowBounds,
          [key]: next,
        },
      };
    },
  });

  controller.createOverlayWindow({ show: false });
  return {
    controller,
    ctx,
    saved,
    emit,
    setBounds: (next: typeof bounds) => {
      bounds = next;
    },
  };
}

describe("computeResizedBounds", () => {
  const base = { x: 100, y: 120, width: 400, height: 250 };

  it("resizes each edge and corner accurately", () => {
    expect(computeResizedBounds(base, "e", 50, 20, 200, 100)).toEqual({
      x: 100,
      y: 120,
      width: 450,
      height: 250,
    });
    expect(computeResizedBounds(base, "s", 20, 40, 200, 100)).toEqual({
      x: 100,
      y: 120,
      width: 400,
      height: 290,
    });
    expect(computeResizedBounds(base, "se", 30, 60, 200, 100)).toEqual({
      x: 100,
      y: 120,
      width: 430,
      height: 310,
    });
    expect(computeResizedBounds(base, "w", 30, 0, 200, 100)).toEqual({
      x: 130,
      y: 120,
      width: 370,
      height: 250,
    });
    expect(computeResizedBounds(base, "n", 0, 25, 200, 100)).toEqual({
      x: 100,
      y: 145,
      width: 400,
      height: 225,
    });
    expect(computeResizedBounds(base, "nw", -20, -10, 200, 100)).toEqual({
      x: 80,
      y: 110,
      width: 420,
      height: 260,
    });
    expect(computeResizedBounds(base, "ne", 15, -15, 200, 100)).toEqual({
      x: 100,
      y: 105,
      width: 415,
      height: 265,
    });
    expect(computeResizedBounds(base, "sw", -15, 35, 200, 100)).toEqual({
      x: 85,
      y: 120,
      width: 415,
      height: 285,
    });
  });

  it("pins the opposite edge when clamped at minWidth / minHeight", () => {
    // Dragging west past minWidth keeps right edge at 100 + 400 = 500.
    expect(computeResizedBounds(base, "w", 350, 0, 200, 100)).toEqual({
      x: 300,
      y: 120,
      width: 200,
      height: 250,
    });
    // Dragging north past minHeight keeps bottom edge at 120 + 250 = 370.
    expect(computeResizedBounds(base, "n", 0, 300, 200, 100)).toEqual({
      x: 100,
      y: 270,
      width: 400,
      height: 100,
    });
    expect(computeResizedBounds(base, "nw", 500, 500, 200, 100)).toEqual({
      x: 300,
      y: 270,
      width: 200,
      height: 100,
    });
  });
});

describe("overlay resizing and XWayland zoom stability", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resizes layer-shell overlays on native Wayland by persisting bounds and applying geometry", () => {
    const layer = createFakeLayer();
    const { saved } = createResizableController({
      platform: "linux",
      nativeWayland: true,
      webContentsId: 901,
      overlayScale: 1.25,
      layer,
    });

    // Saved base is 400x200 * 1.25 = 500x250. Dragging SE by (+100, +50) -> 600x300 / 1.25 = 480x240.
    layer.applyGeometry.mockClear();
    resizeOverlayWindowBy({ webContents: { id: 901 } }, "se", 100, 50);

    expect(saved).toHaveLength(1);
    expect(saved[0]).toEqual({
      key: "reward",
      bounds: { x: 200, y: 150, width: 480, height: 240, displayId: "1" },
    });
    expect(layer.applyGeometry).toHaveBeenCalledTimes(1);
  });

  it("uses expected display zoom instead of webContents.getZoomFactor() when saving XWayland resize events", () => {
    vi.useFakeTimers();
    const { controller, saved, emit, setBounds } = createResizableController({
      platform: "linux",
      nativeWayland: false,
      webContentsId: 902,
      overlayScale: 1.25,
    });

    controller.markRendererReady(902);
    // Let initial programmatic setBounds suppression clear on Linux before user resize event.
    vi.advanceTimersByTime(200);
    // Simulate a resize event arriving after XWayland sets bounds to 525x250 while getZoomFactor() reports 1.
    setBounds({ x: 200, y: 150, width: 525, height: 250 });
    emit("resize");
    vi.advanceTimersByTime(300);

    expect(saved).toHaveLength(1);
    expect(saved[0].bounds.width).toBeCloseTo(420, 4);
    expect(saved[0].bounds.height).toBeCloseTo(200, 4);
  });
});
