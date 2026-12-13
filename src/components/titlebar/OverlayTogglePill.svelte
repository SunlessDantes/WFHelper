<script lang="ts">
  import { onMount } from "svelte";

  import { invoke } from "../../lib/ipc.js";
  import { tr } from "../../lib/i18n.js";
  import {
    applyOverlaySettingsResponse,
    ensureOverlaySettingsLoaded,
    overlaySettings,
  } from "../../stores/overlaySettings.js";

  let togglingOverlays = $state(false);
  const overlaysEnabled = $derived($overlaySettings.overlaysEnabled !== false);
  const overlaysHotkey = $derived(
    $overlaySettings.overlaysToggleHotkeyEnabled && $overlaySettings.overlaysToggleHotkey
      ? $overlaySettings.overlaysToggleHotkey
      : "",
  );
  const overlayToggleTooltip = $derived(
    overlaysHotkey
      ? $tr(overlaysEnabled ? "titlebar.tooltip.overlayOn" : "titlebar.tooltip.overlayOff", {
          hotkey: overlaysHotkey,
        })
      : $tr(
          overlaysEnabled
            ? "titlebar.tooltip.overlayOnNoHotkey"
            : "titlebar.tooltip.overlayOffNoHotkey",
        ),
  );

  async function toggleOverlaysEnabled(): Promise<void> {
    if (togglingOverlays) return;
    togglingOverlays = true;
    const next = !overlaysEnabled;
    try {
      const saved = await invoke("setOverlaySettings", { overlaysEnabled: next });
      if (saved) applyOverlaySettingsResponse(saved);
    } catch {
      // Keep the last confirmed state on save failure.
    } finally {
      togglingOverlays = false;
    }
  }

  function isEditableEventTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  }

  function matchesAcceleratorKey(accelerator: string, event: KeyboardEvent): boolean {
    const parts = accelerator
      .split("+")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) return false;
    let ctrl = false;
    let alt = false;
    let shift = false;
    let meta = false;
    let main: string | null = null;
    for (const part of parts) {
      switch (part.toLowerCase()) {
        case "control":
        case "ctrl":
        case "commandorcontrol":
        case "command":
        case "cmd":
          ctrl = true;
          break;
        case "alt":
        case "option":
          alt = true;
          break;
        case "shift":
          shift = true;
          break;
        case "super":
        case "meta":
          meta = true;
          break;
        default:
          if (main !== null) return false;
          main = part.toLowerCase();
      }
    }
    if (!main) return false;
    if (
      event.ctrlKey !== ctrl ||
      event.altKey !== alt ||
      event.shiftKey !== shift ||
      event.metaKey !== meta
    ) {
      return false;
    }
    let key = event.key;
    if (key === " ") key = "space";
    else if (key.startsWith("Arrow")) key = key.slice(5);
    return key.toLowerCase() === main;
  }

  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat || !overlaysHotkey) return;
    if (isEditableEventTarget(event.target)) return;
    if (!matchesAcceleratorKey(overlaysHotkey, event)) return;
    event.preventDefault();
    void toggleOverlaysEnabled();
  }

  onMount(() => {
    void ensureOverlaySettingsLoaded();
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

<button
  type="button"
  class="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors duration-150 {overlaysEnabled
    ? 'border-success-dim bg-success-bg text-success hover:border-success'
    : 'border-danger-dim bg-danger-bg text-danger hover:border-danger'}"
  title={overlayToggleTooltip}
  aria-label={overlayToggleTooltip}
  aria-pressed={overlaysEnabled}
  data-titlebar-overlays-toggle
  data-overlays-enabled={overlaysEnabled ? "true" : "false"}
  onclick={() => void toggleOverlaysEnabled()}
>
  <svg
    class="h-3 w-3 shrink-0"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M8 2.2v5.2" />
    <path d="M4.6 4.4a5.4 5.4 0 1 0 6.8 0" />
  </svg>
  <span class="whitespace-nowrap">
    {overlaysEnabled ? $tr("titlebar.overlayOn") : $tr("titlebar.overlayOff")}
  </span>
</button>
