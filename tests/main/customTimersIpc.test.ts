import { beforeEach, describe, expect, it, vi } from "vitest";

interface TimerDeps {
  notify: (title: string, body: string) => void;
  broadcast: (timers: unknown[]) => void;
}

const h = vi.hoisted(() => ({
  deps: null as TimerDeps | null,
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  nativeSends: [] as Array<{ title: string; body: string; kind: string }>,
  dispatched: [] as Array<{ source: string; title: string; body: string }>,
  broadcasts: [] as Array<{ channel: string; payload: unknown }>,
  nativeRoute: true,
}));

vi.mock("../../services/logger", () => ({
  withScope: () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }),
}));

vi.mock("../../ipc/ipcSecurity", () => ({
  assertMainRendererSender: () => {},
  handleAuthorized: (channel: string, _assert: unknown, fn: (...args: unknown[]) => unknown) => {
    h.handlers.set(channel, fn);
  },
}));

vi.mock("../../ipc/popoutIpc", () => ({
  broadcastToRenderers: (channel: string, payload: unknown) => {
    h.broadcasts.push({ channel, payload });
  },
}));

vi.mock("../../ipc/worldStateIpc", () => ({
  sendDesktopNotificationRaw: (title: string, body: string, kind: string) => {
    h.nativeSends.push({ title, body, kind });
  },
}));

vi.mock("../../services/customTimers", () => ({
  initCustomTimers: (deps: TimerDeps) => {
    h.deps = deps;
  },
  shutdownCustomTimers: () => {},
  getCustomTimers: () => [],
  saveCustomTimer: (draft: unknown) => (draft ? [draft] : null),
  setCustomTimerEnabled: () => null,
  deleteCustomTimer: () => null,
  testCustomTimer: () => true,
}));

vi.mock("../../services/notificationChannels", () => ({
  dispatch: (payload: { source: string; title: string; body: string }, native?: () => void) => {
    h.dispatched.push(payload);
    if (h.nativeRoute) native?.();
  },
}));

import { register } from "../../ipc/customTimersIpc";
import { CUSTOM_TIMERS_SAVE, CUSTOM_TIMERS_UPDATED } from "../../config/shared/ipcChannels";

describe("custom timers IPC", () => {
  beforeEach(() => {
    h.deps = null;
    h.handlers.clear();
    h.nativeSends.length = 0;
    h.dispatched.length = 0;
    h.broadcasts.length = 0;
    h.nativeRoute = true;
    register();
  });

  it("routes a ring through the customTimers source and logs it as a world entry", () => {
    h.deps!.notify("Loid Voca", "Spend it");
    expect(h.dispatched).toEqual([
      { source: "customTimers", title: "Loid Voca", body: "Spend it" },
    ]);
    expect(h.nativeSends).toEqual([{ title: "Loid Voca", body: "Spend it", kind: "world" }]);
  });

  it("leaves the desktop toast to the route", () => {
    h.nativeRoute = false;
    h.deps!.notify("Loid Voca", "Spend it");
    expect(h.dispatched).toHaveLength(1);
    expect(h.nativeSends).toEqual([]);
  });

  it("broadcasts the saved list to every window", () => {
    h.deps!.broadcast([{ id: "abcd1234" }]);
    expect(h.broadcasts).toEqual([
      { channel: CUSTOM_TIMERS_UPDATED, payload: [{ id: "abcd1234" }] },
    ]);
  });

  it("hands the renderer's draft to the service", () => {
    const save = h.handlers.get(CUSTOM_TIMERS_SAVE)!;
    expect(save({}, { name: "x" })).toEqual([{ name: "x" }]);
  });
});
