import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createOverlayWindowBoundsChangeHandler,
  createOverlayWindowsController,
  moveOverlayWindowBy,
} from "../../ipc/overlay/windows";

type Rect = { x: number; y: number; width: number; height: number };

function outward(rect: Rect, scale: number): Rect {
  const x = Math.floor(rect.x * scale);
  const y = Math.floor(rect.y * scale);
  const width = Math.ceil((rect.x + rect.width) * scale) - x;
  const height = Math.ceil((rect.y + rect.height) * scale) - y;
  return { x, y, width, height };
}

/** Chromium on X11 keeps device pixels and rounds outward on the way in and out. */
function openOverlay(backend: "x11" | "layer" | "wayland" = "x11") {
  const area = { x: 0, y: 0, width: 1536, height: 1000 };
  const display = { id: 1, bounds: area, workArea: area };
  const listeners = new Map<string, () => void>();
  let pixels: Rect;
  const win = {
    webContents: { id: 1, on: vi.fn(), setZoomFactor: vi.fn(), getZoomFactor: () => 1 },
    getBounds: () => outward(pixels, 1 / 1.25),
    setBounds: (rect: Rect) => {
      pixels = outward(rect, 1.25);
      listeners.get("move")?.();
      listeners.get("resize")?.();
    },
    setPosition: (x: number, y: number) => win.setBounds({ ...win.getBounds(), x, y }),
    on: (event: string, listener: () => void) => listeners.set(event, listener),
    loadFile: () => Promise.resolve(),
    isDestroyed: () => false,
  };
  const BrowserWindow = vi.fn(function (options: Rect & { resizable: boolean }) {
    pixels = outward(options, 1.25);
    return win;
  });
  const ctx = {
    overlayWindow: null,
    overlaySettings: { overlayWindowBounds: { reward: { x: 201, y: 153 } } } as never,
    overlayInteractiveMode: true,
  } as Parameters<typeof createOverlayWindowsController>[0]["ctx"];
  createOverlayWindowsController({
    app: { getAppPath: () => "/app" } as never,
    BrowserWindow: BrowserWindow as never,
    screen: {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      getDisplayMatching: () => display,
    } as never,
    ctx,
    log: { warn: () => {}, info: () => {} },
    hardenBrowserWindowNavigation: () => {},
    overlayWindowFile: "/app/renderer/overlay.html",
    displayMode: "primary",
    windowWidth: 420,
    windowHeight: 640,
    windowStateKey: "reward",
    onWindowBoundsChanged: createOverlayWindowBoundsChangeHandler({ ctx, save: () => {} }),
    platform: "linux",
    isNativeWayland: () => backend !== "x11",
    createPresentation: (() =>
      backend === "layer"
        ? { attach: vi.fn(), hide: vi.fn(), applyGeometry: vi.fn() }
        : null) as never,
  }).createOverlayWindow({ show: false });
  vi.advanceTimersByTime(500);
  return { win, ctx, options: BrowserWindow.mock.calls[0][0] };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each([
  ["", 3, 1, { x: 321, y: 193, width: 420, height: 640 }],
  ["se", 2, 1, { x: 201, y: 153, width: 500, height: 680 }],
  ["nw", 20, 1, { x: 381, y: 193, width: 240, height: 600 }],
])("drags an X11 overlay by '%s' at a fractional scale", (edge, dx, dy, wanted) => {
  const { win, ctx, options } = openOverlay();
  for (let tick = 0; tick < 40; tick += 1) moveOverlayWindowBy(win, dx, dy, edge);
  vi.advanceTimersByTime(500);

  const now = win.getBounds();
  for (const key of ["x", "y", "width", "height"] as const)
    expect(Math.abs(now[key] - wanted[key]), key).toBeLessThanOrEqual(4);
  const { x, y } = wanted;
  expect(ctx.overlaySettings.overlayWindowBounds?.reward).toEqual({
    ...(edge ? wanted : { x, y }),
    displayId: "1",
  });
  // A resizable X11 window keeps border presses from the page.
  expect(options.resizable).toBe(false);
});

it("keeps a resized edge with the pointer after it was pulled past the minimum", () => {
  const { win } = openOverlay();
  for (const dx of [0, -300, 120]) moveOverlayWindowBy(win, dx, 0, "e");
  expect(Math.abs(win.getBounds().width - 240)).toBeLessThanOrEqual(4);
});

it("stops a layer surface's edge at the screen margin without moving the far side", () => {
  const { win, ctx } = openOverlay("layer");
  for (const dx of [0, -150, -150]) moveOverlayWindowBy(win, dx, 0, "w");
  expect(ctx.overlaySettings.overlayWindowBounds?.reward).toMatchObject({ x: 16, width: 605 });
});

it("ignores the left and top edges of a plain Wayland window", () => {
  const { win } = openOverlay("wayland");
  const before = win.getBounds();
  for (const edge of ["w", "ne"]) moveOverlayWindowBy(win, -50, -50, edge);
  expect(win.getBounds()).toEqual(before);
});

it.each([
  ["X11; Linux x86_64", "se"],
  ["Windows NT 10.0; Win64", ""],
])("drags the page's corner on %s as '%s'", (userAgent, edge) => {
  const listeners: Array<[string, (event: unknown) => void]> = [];
  const moveBy = vi.fn();
  const window = { innerWidth: 400, innerHeight: 300, addEventListener: vi.fn() };
  runInNewContext(readFileSync("renderer/overlay-drag.js", "utf8"), {
    window,
    navigator: { userAgent },
    document: {
      documentElement: {
        style: {},
        classList: { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() },
        addEventListener: vi.fn(),
      },
      addEventListener: (kind: string, listener: (event: unknown) => void) =>
        listeners.push([kind, listener]),
    },
    Element: class {},
    console: { warn: () => {} },
    requestAnimationFrame: (frame: () => void) => frame(),
  });
  (window as unknown as { installOverlayDrag: (options: unknown) => void }).installOverlayDrag({
    isInteractive: () => true,
    moveBy,
  });
  const fire = (kind: string, x: number, y: number) => {
    const at = { clientX: x, clientY: y, screenX: x, screenY: y };
    const event = { ...at, button: 0, buttons: 1, preventDefault: () => {} };
    for (const [name, listener] of listeners) if (name === kind) listener(event);
  };
  fire("mousedown", 398, 298);
  fire("mousemove", 408, 303);
  expect(moveBy.mock.calls).toEqual([...(edge ? [[0, 0, edge]] : []), [10, 5, edge]]);
});
