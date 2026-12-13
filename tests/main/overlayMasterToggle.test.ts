import { describe, expect, it, vi } from "vitest";

import {
  isArbiSummaryOverlayEnabled,
  isRelicRecommendationOverlayEnabled,
  isRelicRewardsOverlayEnabled,
  isRivenOverlayEnabled,
  isTradeNotificationOverlayEnabled,
  OVERLAY_SETTINGS_DEFAULTS,
  type OverlaySettings,
} from "../../config/runtime/overlaySettings";
import { createOverlaySettingsController } from "../../ipc/overlay/settings";

function buildController() {
  const ctx = {
    overlaySettings: { ...OVERLAY_SETTINGS_DEFAULTS } as unknown as OverlaySettings,
    overlayWindow: null,
    overlayInteractiveMode: false,
    overlayHotkeyRegistered: null,
    overlayInteractionHotkeyRegistered: null,
    rivenRescanHotkeyRegistered: null,
    overlaysToggleHotkeyRegistered: null as string | null,
  };

  const registerCallbacks = new Map<string, () => void>();
  const deps = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    fs: {
      existsSync: vi.fn(() => false),
      readFileSync: vi.fn(() => "{}"),
    } as unknown as Pick<typeof import("node:fs"), "existsSync" | "readFileSync">,
    writeFileAtomic: vi.fn(),
    globalShortcut: {
      register: vi.fn((accelerator: string, cb: () => void) => {
        registerCallbacks.set(accelerator, cb);
        return true;
      }),
      unregister: vi.fn(),
    },
    ctx,
    settingsFile: "/tmp/overlay-settings.json",
    defaults: { ...OVERLAY_SETTINGS_DEFAULTS },
    onRelicRewardTrigger: vi.fn(),
    onToggleOverlayInteractionMode: vi.fn(),
    onRivenRescanTrigger: vi.fn(),
    onOverlaysToggleTrigger: vi.fn(),
    configureWarframeLifecycle: vi.fn(async (_enabled: boolean) => {}),
  };

  const controller = createOverlaySettingsController(deps);
  return { controller, deps, ctx, registerCallbacks };
}

describe("overlay master toggle and hotkey", () => {
  it("registers the overlays toggle hotkey (F10 by default) and releases it cleanly", () => {
    const { controller, deps, ctx, registerCallbacks } = buildController();
    controller.setHotkeysActive(true);

    const accelerator = String(OVERLAY_SETTINGS_DEFAULTS.overlaysToggleHotkey);
    expect(accelerator).toBe("F10");
    expect(ctx.overlaysToggleHotkeyRegistered).toBe(accelerator);
    registerCallbacks.get(accelerator)?.();
    expect(deps.onOverlaysToggleTrigger).toHaveBeenCalledWith("hotkey");

    controller.setHotkeysActive(false);
    expect(deps.globalShortcut.unregister).toHaveBeenCalledWith(accelerator);
    expect(ctx.overlaysToggleHotkeyRegistered).toBeNull();
  });

  it("normalizes overlaysToggleHotkey and disables every overlay when overlaysEnabled is false", () => {
    const { controller } = buildController();
    expect(
      controller.normalizeOverlaySettings({ overlaysToggleHotkey: "" }).overlaysToggleHotkey,
    ).toBe("F10");
    expect(
      controller.normalizeOverlaySettings({ overlaysToggleHotkey: "ctrl+f10" })
        .overlaysToggleHotkey,
    ).toBe("Control+F10");

    const muted = {
      ...OVERLAY_SETTINGS_DEFAULTS,
      overlaysEnabled: false,
      rivenOverlayEnabled: false,
    };
    expect(isRelicRewardsOverlayEnabled(muted)).toBe(false);
    expect(isRelicRecommendationOverlayEnabled(muted)).toBe(false);
    expect(isTradeNotificationOverlayEnabled(muted)).toBe(false);
    expect(isRivenOverlayEnabled(muted)).toBe(false);
    expect(isArbiSummaryOverlayEnabled(muted)).toBe(false);

    // Re-enabling the master switch restores individual toggles untouched.
    const unmuted = { ...muted, overlaysEnabled: true };
    expect(isRelicRewardsOverlayEnabled(unmuted)).toBe(true);
    expect(isRivenOverlayEnabled(unmuted)).toBe(false);
  });
});
