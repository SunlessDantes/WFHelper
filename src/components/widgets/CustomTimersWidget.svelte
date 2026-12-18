<script lang="ts">
  import { onMount } from "svelte";

  import type { CustomTimer } from "../../../config/shared/customTimers.js";
  import { timeTo } from "../../lib/format.js";
  import { locale, tr } from "../../lib/i18n.js";
  import { invoke, on } from "../../lib/ipc.js";
  import { nextRingLabel, upcomingTimers } from "../../lib/world/customTimers.js";
  import { dashboardLayout, settingNumber, widgetSettings } from "../../stores/dashboard.js";
  import WidgetFrame from "./WidgetFrame.svelte";

  interface Props {
    nowMs: number;
  }

  const { nowMs }: Props = $props();

  /** Under an hour reads as warning, under ten minutes as danger, as on the World tab. */
  const URGENT_MS = 60 * 60_000;
  const CRITICAL_MS = 10 * 60_000;

  let timers = $state<CustomTimer[]>([]);
  let loaded = $state(false);
  let failed = $state(false);

  onMount(() => {
    invoke("getCustomTimers")
      .then((snapshot) => {
        timers = snapshot.timers;
      })
      .catch(() => {
        failed = true;
      })
      .finally(() => {
        loaded = true;
      });
    return on("custom-timers-updated", (next) => {
      timers = next;
      failed = false;
      loaded = true;
    });
  });

  const settings = $derived(widgetSettings($dashboardLayout, "widget.customTimers"));
  const limit = $derived(settingNumber(settings, "limit", 5));
  const upcoming = $derived(upcomingTimers(timers, nowMs));
  const shown = $derived(upcoming.slice(0, limit));
  const off = $derived(timers.length - upcoming.length);
</script>

<WidgetFrame
  widgetId="widget.customTimers"
  loading={!loaded}
  errorKey={failed ? "customTimers.loadFailed" : null}
  empty={upcoming.length === 0}
  emptyKey={timers.length === 0 ? "customTimers.empty" : "dashboard.timers.allOff"}
  overflow={upcoming.length - shown.length}
>
  {#snippet subtitle()}
    {#if off > 0 && !failed}
      <p class="m-0 text-[0.68rem] uppercase tracking-[0.06em] text-text-muted" data-widget-status>
        {$tr("dashboard.timers.offCount", { count: String(off) })}
      </p>
    {/if}
  {/snippet}
  <ul class="m-0 max-h-[340px] flex-1 list-none overflow-y-auto p-0">
    {#each shown as row (row.timer.id)}
      <li
        class="flex items-baseline gap-2 py-1 text-sm"
        data-widget-timer={row.timer.id}
        title={$tr("customTimers.nextRing", { when: nextRingLabel(row.next, $locale) })}
      >
        <span class="min-w-0 flex-1 truncate text-text-secondary">{row.timer.name}</span>
        <span
          class="shrink-0 tabular-nums text-xs"
          class:text-text-primary={row.left >= URGENT_MS}
          class:text-warning={row.left < URGENT_MS && row.left >= CRITICAL_MS}
          class:text-danger={row.left < CRITICAL_MS}
          data-widget-timer-countdown>{timeTo(new Date(row.next), nowMs)}</span
        >
      </li>
    {/each}
  </ul>
</WidgetFrame>
