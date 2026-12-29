<script lang="ts">
  import {
    ARENA_ENDO_MODIFIER_FULL_NAMES,
    ARENA_ENDO_MODIFIER_LABELS,
    ARENA_ENDO_MODIFIERS,
    effectiveArenaEndoModifier,
    formatArenaEndoNode,
    type ArenaEndoModifier,
    type ArenaEndoRunRecord,
    type ArenaEndoWave,
  } from "../../../config/shared/arenaEndoTypes.js";
  import { formatDateTime } from "../../lib/dateFormat.js";
  import {
    arenaEndoBenchmark,
    estimateHostExpectedEndo,
    formatArenaDuration,
  } from "../../lib/arenaEndoStats.js";
  import { confirmWithDialog, invoke } from "../../lib/ipc.js";
  import { locale, tr as t } from "../../lib/i18n.js";
  import { itemDb } from "../../stores/data.js";
  import { dateFormat } from "../../stores/preferences.js";
  import {
    deleteArenaEndoRun,
    deleteArenaEndoRunLog,
    updateArenaEndoAnnotations,
    updateArenaEndoNotes,
    updateArenaEndoTags,
  } from "../../stores/arenaEndoRuns.js";
  import ThemedButton from "../ThemedButton.svelte";
  import ThemedPanel from "../ThemedPanel.svelte";

  interface Props {
    run: ArenaEndoRunRecord;
    orderedRuns: ArenaEndoRunRecord[];
    allRuns: ArenaEndoRunRecord[];
    onBack: () => void;
    onNavigate: (id: string) => void;
  }

  const { run, orderedRuns, allRuns, onBack, onNavigate }: Props = $props();

  let endoDraft = $state<string | number | null>("");
  let modifierDraft = $state<ArenaEndoModifier | "">("");
  let tagDraft = $state("");
  let notesDraft = $state("");
  let busy = $state(false);
  let lastSyncedId = $state("");
  let primerInfoOpen = $state(false);
  let spawnsInfoOpen = $state(false);
  let expectedEndoInfoOpen = $state(false);

  $effect(() => {
    if (run.id !== lastSyncedId) {
      lastSyncedId = run.id;
      endoDraft = run.ocr?.endoTotal !== undefined ? String(run.ocr.endoTotal) : "";
      modifierDraft = run.ocr?.modifier && run.ocr.modifier !== "UNKNOWN" ? run.ocr.modifier : "";
      tagDraft = (run.tags ?? []).join(", ");
      notesDraft = run.notes ?? "";
    }
  });

  const MOD_DROP_BOOSTER_FALLBACK_URL =
    "https://browse.wf/Lotus/Interface/Icons/StoreIcons/Boosters/ModDropChanceBooster.png";

  const idx = $derived(orderedRuns.findIndex((r) => r.id === run.id));
  const prevRun = $derived(idx > 0 ? orderedRuns[idx - 1] : null);
  const nextRun = $derived(idx >= 0 && idx < orderedRuns.length - 1 ? orderedRuns[idx + 1] : null);
  const benchmark = $derived(arenaEndoBenchmark(run, allRuns));
  const expectedEndo = $derived(estimateHostExpectedEndo(run));
  const displayModifier = $derived(effectiveArenaEndoModifier(run));
  const nidusMelee = $derived.by(() => {
    const audit = run.loadoutAudit;
    if (!audit) return "—";
    if (audit.frameMelees?.nidus) return audit.frameMelees.nidus;
    if (audit.frameWeapons?.prismaSkana?.startsWith("Nidus")) return "Prisma Skana";
    if (audit.frameWeapons?.akariusRipkas?.startsWith("Nidus")) return "Ripkas";
    return "—";
  });
  const khoraMelee = $derived.by(() => {
    const audit = run.loadoutAudit;
    if (!audit) return "—";
    if (audit.frameMelees?.khora) return audit.frameMelees.khora;
    if (audit.frameWeapons?.prismaSkana?.startsWith("Khora")) return "Prisma Skana";
    if (audit.khoraHasRipkas || audit.frameWeapons?.akariusRipkas?.startsWith("Khora")) {
      return "Ripkas";
    }
    return "—";
  });

  function isPrekillWave(wave: ArenaEndoWave): boolean {
    return Boolean(run.spawns?.prekillCandidate && wave.index === 1);
  }
  const modDropBoosterIcon = $derived(
    $itemDb["/Lotus/Types/StoreItems/Boosters/ModDropChanceBoosterStoreItem"]?.imageUrl ??
      $itemDb["/Lotus/Types/Boosters/ModDropChanceBooster"]?.imageUrl ??
      MOD_DROP_BOOSTER_FALLBACK_URL,
  );
  let boosterIconSrc = $state("");
  let boosterIconFailed = $state(false);

  $effect(() => {
    boosterIconSrc = modDropBoosterIcon;
    boosterIconFailed = false;
  });

  function onBoosterIconError(): void {
    if (boosterIconSrc !== MOD_DROP_BOOSTER_FALLBACK_URL) {
      boosterIconSrc = MOD_DROP_BOOSTER_FALLBACK_URL;
      return;
    }
    boosterIconFailed = true;
  }

  const primerSummary = $derived.by(() => {
    const p = run.primerTelemetry;
    if (!p || p.burstDurationsSec.length === 0) return null;
    const sum = p.burstDurationsSec.reduce((a, b) => a + b, 0);
    return {
      avg: sum / p.burstDurationsSec.length,
      min: Math.min(...p.burstDurationsSec),
      max: Math.max(...p.burstDurationsSec),
    };
  });

  async function saveAnnotations(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const trimmed = String(endoDraft ?? "").trim();
      const parsedEndo = trimmed === "" ? null : Number(trimmed);
      const endoTotal =
        parsedEndo === null
          ? null
          : Number.isFinite(parsedEndo) && parsedEndo >= 0
            ? Math.round(parsedEndo)
            : null;
      const modifier: ArenaEndoModifier | null = modifierDraft === "" ? null : modifierDraft;
      await updateArenaEndoAnnotations(run.id, { endoTotal, modifier });
    } finally {
      busy = false;
    }
  }

  async function saveTagsAndNotes(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const tags = tagDraft
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await updateArenaEndoTags(run.id, tags);
      await updateArenaEndoNotes(run.id, notesDraft);
    } finally {
      busy = false;
    }
  }

  async function handleDeleteLog(): Promise<void> {
    const ok = await confirmWithDialog($t("arenaEndo.confirmDeleteLog"), $t);
    if (!ok) return;
    await deleteArenaEndoRunLog(run.id);
  }

  async function handleDeleteRun(): Promise<void> {
    const ok = await confirmWithDialog($t("arbi.confirmDeleteRun"), $t);
    if (!ok) return;
    await deleteArenaEndoRun(run.id);
    onBack();
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") {
      if (primerInfoOpen) primerInfoOpen = false;
      if (spawnsInfoOpen) spawnsInfoOpen = false;
      if (expectedEndoInfoOpen) expectedEndoInfoOpen = false;
    }
  }}
/>

<div class="flex flex-col gap-3" data-arena-endo-detail>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div class="flex items-center gap-2">
      <ThemedButton onClick={onBack}>{$t("common.back")}</ThemedButton>
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={!prevRun}
          onclick={() => prevRun && onNavigate(prevRun.id)}
        >
          ←
        </button>
        <button
          type="button"
          class="btn-secondary btn-sm"
          disabled={!nextRun}
          onclick={() => nextRun && onNavigate(nextRun.id)}
        >
          →
        </button>
      </div>
      <div class="flex flex-col">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="m-0 font-display text-lg font-bold text-text-primary">
            {formatArenaEndoNode(run.node)} · {formatDateTime(run.startedAt, $dateFormat, $locale)}
          </h2>
          <span
            class="rounded border px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide {run.outcome ===
            'SUCCEEDED'
              ? 'border-success/40 bg-success/10 text-success'
              : 'border-danger/40 bg-danger/10 text-danger'}"
          >
            {run.outcome === "SUCCEEDED"
              ? $t("arenaEndo.outcome.succeeded")
              : $t("arenaEndo.outcome.aborted")}
          </span>
          <span
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center"
            role="img"
            aria-label="{$t('arenaEndo.booster')}: {run.boosterDetectedLocal
              ? $t('arenaEndo.yes')
              : $t('arenaEndo.no')}"
            title="{$t('arenaEndo.booster')}: {run.boosterDetectedLocal
              ? $t('arenaEndo.yes')
              : $t('arenaEndo.no')}"
          >
            {#if !boosterIconFailed}
              <img
                src={boosterIconSrc || modDropBoosterIcon}
                alt=""
                class="h-8 w-8 object-contain {run.boosterDetectedLocal
                  ? ''
                  : 'opacity-35 grayscale'}"
                onerror={onBoosterIconError}
              />
            {:else}
              <svg
                class="h-6 w-6 {run.boosterDetectedLocal
                  ? 'text-accent'
                  : 'text-text-muted opacity-35'}"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
                <path d="M18 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
              </svg>
            {/if}
          </span>
        </div>
        <span class="text-xs text-text-muted">
          {run.role} · {ARENA_ENDO_MODIFIER_LABELS[
            displayModifier
          ]}{#if run.players && run.players.length > 0}
            · {run.players.join(", ")}{/if}
        </span>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-1.5">
      {#if run.logFile}
        <button
          type="button"
          class="btn-secondary btn-sm"
          onclick={() => void invoke("exportArenaEndoRunLog", run.id)}
        >
          {$t("arbi.exportLog")}
        </button>
        <button
          type="button"
          class="btn-secondary btn-sm"
          onclick={() => void invoke("showArenaEndoRunLogInFolder", run.id)}
        >
          {$t("arbi.showInFolder")}
        </button>
        <button type="button" class="btn-secondary btn-sm" onclick={() => void handleDeleteLog()}>
          {$t("arbi.deleteLog")}
        </button>
      {/if}
      <button
        type="button"
        class="cursor-pointer rounded border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/20"
        onclick={() => void handleDeleteRun()}
      >
        {$t("common.delete")}
      </button>
    </div>
  </div>

  {#if run.role === "CLIENT"}
    <div
      class="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
      data-arena-client-notice
    >
      {$t("arenaEndo.clientNotice")}
    </div>
  {/if}

  <div class="grid grid-cols-4 gap-1.5 max-[900px]:grid-cols-2">
    <ThemedPanel className="flex items-center justify-between gap-2 px-2.5 py-1">
      <span class="text-[0.6rem] uppercase tracking-wide text-text-muted">
        {$t("arenaEndo.col.duration")}
      </span>
      <span class="font-display text-sm font-semibold leading-none text-text-primary">
        {formatArenaDuration(run.durationSec)}
      </span>
    </ThemedPanel>

    <ThemedPanel className="flex items-center justify-between gap-2 px-2.5 py-1">
      <span class="text-[0.6rem] uppercase tracking-wide text-text-muted">
        {$t("arenaEndo.col.modifier")}
      </span>
      <span
        class="font-display text-sm font-semibold leading-none {displayModifier === 'TE'
          ? 'text-info'
          : displayModifier === 'RAD'
            ? 'text-warning'
            : displayModifier === 'REIN'
              ? 'text-success'
              : 'text-text-primary'}"
        title={ARENA_ENDO_MODIFIER_FULL_NAMES[displayModifier]}
      >
        {ARENA_ENDO_MODIFIER_LABELS[displayModifier]}
      </span>
    </ThemedPanel>

    <ThemedPanel className="flex items-center justify-between gap-2 px-2.5 py-1">
      <div class="flex items-center gap-1">
        <span
          class="cursor-help text-[0.6rem] uppercase tracking-wide text-text-muted"
          title={$t("arenaEndo.expectedEndoHint")}
        >
          {$t("arenaEndo.expectedEndo")}
        </span>
        <button
          type="button"
          data-arena-expected-endo-info
          aria-label={$t("arenaEndo.expectedEndoInfoTitle")}
          title={$t("arenaEndo.expectedEndoInfoTitle")}
          class="flex h-3.5 w-3.5 cursor-pointer items-center justify-center rounded-full border border-border text-[0.55rem] font-semibold text-text-muted transition-colors hover:border-accent hover:text-accent"
          onclick={() => (expectedEndoInfoOpen = true)}
        >
          ?
        </button>
      </div>
      <div class="flex items-baseline gap-1.5">
        <span class="font-display text-sm font-semibold leading-none text-text-primary">
          {expectedEndo ? `≈${expectedEndo.expected.toLocaleString($locale)}` : "—"}
        </span>
        {#if expectedEndo && expectedEndo.deltaPct !== null}
          <span
            class="text-[0.6rem] leading-none {expectedEndo.deltaPct >= 0
              ? 'text-success'
              : 'text-danger'}"
          >
            {expectedEndo.deltaPct >= 0 ? "+" : ""}{expectedEndo.deltaPct}%
          </span>
        {/if}
      </div>
    </ThemedPanel>

    <ThemedPanel className="flex items-center justify-between gap-2 px-2.5 py-1">
      <span class="text-[0.6rem] uppercase tracking-wide text-text-muted">
        {$t("arenaEndo.col.endo")}
      </span>
      <div class="flex items-baseline gap-1.5">
        <span class="font-display text-sm font-semibold leading-none text-accent">
          {run.ocr?.endoTotal !== undefined ? run.ocr.endoTotal.toLocaleString($locale) : "—"}
        </span>
        {#if benchmark && benchmark.sampleSize >= 2}
          <span class="text-[0.6rem] leading-none text-text-muted">
            {$t("arenaEndo.benchmark", {
              median: benchmark.medianEndo.toLocaleString($locale),
              pct: String(benchmark.percentile),
              n: String(benchmark.sampleSize),
            })}
          </span>
        {/if}
      </div>
    </ThemedPanel>
  </div>

  {#if run.deaths.length > 0}
    <ThemedPanel className="flex flex-col gap-1.5 px-3 py-2">
      <h3
        class="m-0 font-display text-xs font-semibold uppercase tracking-wide text-text-primary"
        data-arena-deaths
      >
        {$t("arenaEndo.deathsTitle", { count: String(run.deaths.length) })}
      </h3>
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-left text-xs">
          <thead>
            <tr class="border-b border-border-subtle uppercase text-text-muted">
              <th class="px-2 py-1 text-right">Time</th>
              <th class="px-2 py-1">Victim</th>
              <th class="px-2 py-1">Killer</th>
            </tr>
          </thead>
          <tbody>
            {#each run.deaths as death, i (`${i}-${death.tsSec}`)}
              <tr class="border-b border-border-subtle/50">
                <td class="px-2 py-1 text-right font-mono text-text-secondary">
                  {death.tsSec.toFixed(1)}s
                </td>
                <td class="px-2 py-1 text-text-primary">{death.victim}</td>
                <td class="px-2 py-1 text-text-secondary">{death.killer}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </ThemedPanel>
  {/if}

  <ThemedPanel className="flex flex-wrap items-end gap-3 p-3">
    <label class="flex flex-col gap-1 text-xs text-text-secondary">
      <span class="flex items-center gap-1.5">
        {$t("arenaEndo.endoInput")}
        {#if run.ocr?.endoSource === "ocr"}
          <span
            class="rounded border border-info/40 bg-info/10 px-1 py-px text-[0.6rem] font-semibold uppercase text-info"
          >
            OCR
          </span>
        {/if}
      </span>
      <input
        type="number"
        min="0"
        max="1000000"
        bind:value={endoDraft}
        placeholder="e.g. 3850"
        class="h-8 w-36 rounded border border-border bg-bg-surface px-2 text-sm text-text-primary outline-none focus:border-accent-dim"
      />
    </label>

    <label class="flex flex-col gap-1 text-xs text-text-secondary">
      <span class="flex items-center gap-1.5">
        {$t("arenaEndo.col.modifier")}
        {#if displayModifier !== "UNKNOWN"}
          <span
            title={ARENA_ENDO_MODIFIER_FULL_NAMES[displayModifier]}
            class="cursor-help rounded border px-1 py-px text-[0.6rem] font-semibold {displayModifier ===
            'TE'
              ? 'border-info/40 bg-info/10 text-info'
              : displayModifier === 'RAD'
                ? 'border-warning/40 bg-warning/10 text-warning'
                : 'border-success/40 bg-success/10 text-success'}"
          >
            {ARENA_ENDO_MODIFIER_LABELS[displayModifier]}
          </span>
        {/if}
        {#if run.ocr?.modifierSource === "ocr"}
          <span
            class="rounded border border-info/40 bg-info/10 px-1 py-px text-[0.6rem] font-semibold uppercase text-info"
          >
            OCR
          </span>
        {/if}
      </span>
      <select
        bind:value={modifierDraft}
        class="h-8 rounded border border-border bg-bg-surface px-2 text-sm text-text-primary outline-none focus:border-accent-dim"
      >
        <option value="">—</option>
        {#each ARENA_ENDO_MODIFIERS as mod (mod)}
          <option value={mod} title={ARENA_ENDO_MODIFIER_FULL_NAMES[mod]}>
            {ARENA_ENDO_MODIFIER_LABELS[mod]}
          </option>
        {/each}
      </select>
    </label>

    <ThemedButton disabled={busy} onClick={() => void saveAnnotations()}>
      {$t("common.save")}
    </ThemedButton>

    {#if run.firstEndoIconSec !== null}
      <span class="ml-auto text-xs text-text-muted">
        {$t("arenaEndo.firstEndoIcon", { sec: run.firstEndoIconSec.toFixed(1) })}
      </span>
    {/if}
  </ThemedPanel>

  {#if run.spawns}
    <ThemedPanel className="flex flex-col gap-2.5 p-3">
      <div class="flex flex-wrap items-center justify-between gap-2" data-arena-spawns>
        <div class="flex items-center gap-1.5">
          <h3 class="m-0 font-display text-sm font-semibold text-text-primary">
            {$t("arenaEndo.spawnsTitle")}
          </h3>
          <button
            type="button"
            data-arena-spawns-info
            aria-label={$t("arenaEndo.spawnsInfoTitle")}
            title={$t("arenaEndo.spawnsInfoTitle")}
            class="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-border text-[0.65rem] font-semibold text-text-muted transition-colors hover:border-accent hover:text-accent"
            onclick={() => (spawnsInfoOpen = true)}
          >
            ?
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 text-[0.7rem]">
          <span
            class="cursor-help rounded border border-border px-1.5 py-0.5 text-text-secondary"
            title={$t("arenaEndo.spawnsHint")}
          >
            {$t("arenaEndo.totalChamps", { count: String(run.spawns.totalChamps) })}
          </span>
          <span class="rounded border border-border px-1.5 py-0.5 text-text-secondary">
            {$t("arenaEndo.zuraCount", { count: String(run.spawns.zuraCount) })}
          </span>
          <span class="rounded border border-border px-1.5 py-0.5 text-text-secondary">
            {$t("arenaEndo.dhurnamCount", {
              count: String(
                run.spawns.dhurnamCount ??
                  run.spawns.waves.reduce(
                    (sum, w) => sum + w.archetypes.filter((a) => a === "Dhurnam").length,
                    0,
                  ),
              ),
            })}
          </span>
          {#if run.spawns.waves.length > 0}
            <span class="rounded border border-border px-1.5 py-0.5 text-text-secondary">
              {$t("arenaEndo.waveCount", { count: String(run.spawns.waves.length) })}
            </span>
          {/if}
          {#if run.spawns.prekillCandidate}
            <span class="rounded border border-info/40 bg-info/10 px-1.5 py-0.5 text-info">
              {$t("arenaEndo.prekillFlag")}
            </span>
          {/if}
          {#if run.spawns.minBuggedKills > 0}
            <span class="rounded border border-danger/40 bg-danger/10 px-1.5 py-0.5 text-danger">
              {$t("arenaEndo.buggedFloor", { count: String(run.spawns.minBuggedKills) })}
            </span>
          {/if}
          {#if run.spawns.highAddBugRisk}
            <span class="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-warning">
              {$t("arenaEndo.highAddRisk")}
            </span>
          {/if}
        </div>
      </div>

      <div class="flex flex-wrap gap-3 text-xs text-text-secondary">
        <span
          >Hyekkas: <strong class="text-text-primary">{run.spawns.subSpawns.hyekkas}</strong></span
        >
        <span>Drones: <strong class="text-text-primary">{run.spawns.subSpawns.drones}</strong></span
        >
        <span>Decoys: <strong class="text-text-primary">{run.spawns.subSpawns.decoys}</strong></span
        >
        <span
          >Turrets: <strong class="text-text-primary">{run.spawns.subSpawns.turrets}</strong></span
        >
      </div>

      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-left text-xs">
          <thead>
            <tr class="border-b border-border-subtle uppercase text-text-muted">
              <th class="px-2 py-1.5">Wave</th>
              <th class="px-2 py-1.5 text-right">Start</th>
              <th class="px-2 py-1.5 text-right">Count</th>
              <th class="px-2 py-1.5 text-right">TTK</th>
              <th class="px-2 py-1.5 text-right" title={$t("arenaEndo.trueTtkHint")}>
                {$t("arenaEndo.col.trueTtk")}
              </th>
              <th class="px-2 py-1.5 text-center" title={$t("arenaEndo.killSpreadHint")}>
                {$t("arenaEndo.col.killCleanliness")}
              </th>
              <th class="px-2 py-1.5">Archetypes</th>
            </tr>
          </thead>
          <tbody>
            {#each run.spawns.waves as wave (wave.index)}
              <tr
                class="border-b border-border-subtle/50 {isPrekillWave(wave) ? 'bg-info/10' : ''}"
              >
                <td class="px-2 py-1.5 font-semibold text-text-primary">W{wave.index}</td>
                <td class="px-2 py-1.5 text-right font-mono text-text-secondary">
                  {(wave.startSec - run.t0).toFixed(1)}s
                </td>
                <td class="px-2 py-1.5 text-right font-mono text-text-primary">
                  {wave.champCount}
                </td>
                <td class="px-2 py-1.5 text-right font-mono text-text-primary">
                  {isPrekillWave(wave) || wave.ttkSec === null ? "—" : `${wave.ttkSec.toFixed(1)}s`}
                </td>
                <td class="px-2 py-1.5 text-right font-mono text-text-primary">
                  {wave.trueTtkSec != null ? `${wave.trueTtkSec.toFixed(2)}s` : "—"}
                </td>
                <td class="whitespace-nowrap px-2 py-1.5 text-center">
                  {#if wave.killSpreadSec == null}
                    <span class="text-text-muted">—</span>
                  {:else if wave.killSpreadSec <= 0.2}
                    <span
                      class="rounded border border-success/40 bg-success/10 px-1.5 py-0.5 text-[0.65rem] font-semibold text-success"
                    >
                      {$t("arenaEndo.killClean")}
                    </span>
                  {:else}
                    <span
                      class="rounded border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-[0.65rem] font-semibold text-warning"
                    >
                      {$t("arenaEndo.killDelayed", { sec: wave.killSpreadSec.toFixed(2) })}
                    </span>
                  {/if}
                </td>
                <td class="px-2 py-1.5 text-text-secondary">{wave.archetypes.join(", ")}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </ThemedPanel>
  {/if}

  {#if run.loadoutAudit}
    <ThemedPanel className="flex flex-col gap-2 p-3">
      <h3 class="m-0 font-display text-sm font-semibold text-text-primary" data-arena-loadout>
        {$t("arenaEndo.loadoutTitle")}
      </h3>
      {#if run.players && run.players.length > 0}
        <p class="m-0 text-xs text-text-secondary">
          {$t("arenaEndo.squad")}: <span class="text-text-primary">{run.players.join(", ")}</span>
        </p>
      {/if}
      <div class="flex flex-wrap gap-1.5 text-xs">
        <span class="rounded border border-border px-2 py-0.5 text-text-secondary">
          Despoil:
          <strong class="text-text-primary">
            {run.loadoutAudit.despoilCount > 0 ? $t("arenaEndo.yes") : $t("arenaEndo.no")}
          </strong>
        </span>
        <span class="rounded border border-border px-2 py-0.5 text-text-secondary">
          Pilfering Dome:
          <strong class="text-text-primary">
            {run.loadoutAudit.pilferingDome ? $t("arenaEndo.yes") : $t("arenaEndo.no")}
          </strong>
        </span>
        <span class="rounded border border-border px-2 py-0.5 text-text-secondary">
          Nidus:
          <strong class="text-text-primary">{nidusMelee}</strong>
        </span>
        <span class="rounded border border-border px-2 py-0.5 text-text-secondary">
          Khora:
          <strong class="text-text-primary">{khoraMelee}</strong>
        </span>
        <span class="rounded border border-border px-2 py-0.5 text-text-secondary">
          Reave:
          <strong class="text-text-primary">
            {run.loadoutAudit.hasReave ? $t("arenaEndo.yes") : $t("arenaEndo.no")}
          </strong>
        </span>
      </div>
      {#if run.loadoutAudit.warnings.length > 0}
        <ul class="m-0 list-disc pl-5 text-xs text-warning">
          {#each run.loadoutAudit.warnings as warning (warning)}
            <li>{warning}</li>
          {/each}
        </ul>
      {/if}
    </ThemedPanel>
  {/if}

  {#if run.primerTelemetry}
    <ThemedPanel className="flex flex-col gap-2 p-3">
      <div class="flex items-center gap-1.5" data-arena-primer>
        <h3 class="m-0 font-display text-sm font-semibold text-text-primary">
          {$t("arenaEndo.primerTitle")}
        </h3>
        <button
          type="button"
          data-arena-primer-info
          aria-label={$t("arenaEndo.primerInfoTitle")}
          title={$t("arenaEndo.primerInfoTitle")}
          class="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-border text-[0.65rem] font-semibold text-text-muted transition-colors hover:border-accent hover:text-accent"
          onclick={() => (primerInfoOpen = true)}
        >
          ?
        </button>
      </div>
      <div class="flex flex-wrap gap-3 text-xs text-text-secondary">
        <span
          >Bursts: <strong class="text-text-primary">{run.primerTelemetry.burstCount}</strong></span
        >
        {#if primerSummary}
          <span>
            Avg Latency:
            <strong class="text-text-primary">{primerSummary.avg.toFixed(2)}s</strong>
            ({primerSummary.min.toFixed(2)}s – {primerSummary.max.toFixed(2)}s)
          </span>
        {/if}
        <span>
          Plateau:
          <strong class="text-text-primary">
            {Math.round(run.primerTelemetry.plateauReachedRatio * 100)}%
          </strong>
        </span>
        {#if run.primerTelemetry.avgEffectiveMultiplier !== null}
          <span>
            Avg Mult:
            <strong class="text-text-primary">{run.primerTelemetry.avgEffectiveMultiplier}x</strong>
          </span>
        {/if}
      </div>
    </ThemedPanel>
  {/if}

  <ThemedPanel className="flex flex-col gap-2 p-3">
    <label class="flex flex-col gap-1 text-xs text-text-secondary">
      <span>{$t("arenaEndo.col.tags")}</span>
      <input
        type="text"
        bind:value={tagDraft}
        placeholder="tag1, tag2"
        class="h-8 rounded border border-border bg-bg-surface px-2 text-sm text-text-primary outline-none focus:border-accent-dim"
      />
    </label>
    <label class="flex flex-col gap-1 text-xs text-text-secondary">
      <span>{$t("arbi.notes.label")}</span>
      <textarea
        rows="2"
        bind:value={notesDraft}
        placeholder={$t("arbi.notes.placeholder")}
        class="rounded border border-border bg-bg-surface p-2 text-sm text-text-primary outline-none focus:border-accent-dim"
      ></textarea>
    </label>
    <div>
      <ThemedButton disabled={busy} onClick={() => void saveTagsAndNotes()}>
        {$t("common.save")}
      </ThemedButton>
    </div>
  </ThemedPanel>

  {#if primerInfoOpen}
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        class="fixed inset-0 cursor-default border-0 bg-bg-deep/75"
        aria-label={$t("common.close")}
        onclick={() => (primerInfoOpen = false)}
      ></button>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arena-primer-info-title"
        class="relative z-10 flex w-full max-w-lg flex-col gap-3 rounded-[var(--radius-md)] border border-border bg-bg-surface p-4 shadow-xl"
      >
        <h3
          id="arena-primer-info-title"
          class="m-0 font-display text-base font-semibold text-text-primary"
        >
          {$t("arenaEndo.primerInfoTitle")}
        </h3>
        <p class="m-0 text-xs leading-relaxed text-text-secondary">
          {$t("arenaEndo.primerInfoHow")}
        </p>
        <ul class="m-0 flex flex-col gap-1.5 pl-4 text-xs leading-relaxed text-text-secondary">
          <li>{$t("arenaEndo.primerInfoBursts")}</li>
          <li>{$t("arenaEndo.primerInfoLatency")}</li>
          <li>{$t("arenaEndo.primerInfoPlateau")}</li>
          <li>{$t("arenaEndo.primerInfoMult")}</li>
        </ul>
        <div class="flex justify-end">
          <ThemedButton onClick={() => (primerInfoOpen = false)}>{$t("common.close")}</ThemedButton>
        </div>
      </div>
    </div>
  {/if}

  {#if spawnsInfoOpen}
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        class="fixed inset-0 cursor-default border-0 bg-bg-deep/75"
        aria-label={$t("common.close")}
        onclick={() => (spawnsInfoOpen = false)}
      ></button>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arena-spawns-info-title"
        class="relative z-10 flex w-full max-w-lg flex-col gap-3 rounded-[var(--radius-md)] border border-border bg-bg-surface p-4 shadow-xl"
      >
        <h3
          id="arena-spawns-info-title"
          class="m-0 font-display text-base font-semibold text-text-primary"
        >
          {$t("arenaEndo.spawnsInfoTitle")}
        </h3>
        <ul class="m-0 flex flex-col gap-1.5 pl-4 text-xs leading-relaxed text-text-secondary">
          <li>{$t("arenaEndo.spawnsInfoStart")}</li>
          <li>{$t("arenaEndo.spawnsInfoTtk")}</li>
          <li>{$t("arenaEndo.spawnsInfoTrueTtk")}</li>
          <li>{$t("arenaEndo.spawnsInfoKill")}</li>
          <li>{$t("arenaEndo.spawnsInfoAddRisk")}</li>
        </ul>
        <div class="flex justify-end">
          <ThemedButton onClick={() => (spawnsInfoOpen = false)}>{$t("common.close")}</ThemedButton>
        </div>
      </div>
    </div>
  {/if}

  {#if expectedEndoInfoOpen}
    <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        class="fixed inset-0 cursor-default border-0 bg-bg-deep/75"
        aria-label={$t("common.close")}
        onclick={() => (expectedEndoInfoOpen = false)}
      ></button>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arena-expected-endo-info-title"
        class="relative z-10 flex w-full max-w-lg flex-col gap-3 rounded-[var(--radius-md)] border border-border bg-bg-surface p-4 shadow-xl"
      >
        <h3
          id="arena-expected-endo-info-title"
          class="m-0 font-display text-base font-semibold text-text-primary"
        >
          {$t("arenaEndo.expectedEndoInfoTitle")}
        </h3>
        <p
          class="m-0 rounded border border-border bg-bg-raised px-2.5 py-2 font-mono text-xs text-text-primary"
        >
          E = ModBooster × (R × 57.24 × 2.73 + D × 29.58 × 2.73 + Z × 57.24 × zuraMult) +
          Missionreward
        </p>
        <div class="flex flex-col gap-1 font-mono text-xs text-text-secondary">
          <div>
            <span class="text-text-primary">D</span> = {$t("arenaEndo.expectedEndoLegendD")}
          </div>
          <div>
            <span class="text-text-primary">Z</span> = {$t("arenaEndo.expectedEndoLegendZ")}
          </div>
          <div>
            <span class="text-text-primary">N</span> = {$t("arenaEndo.expectedEndoLegendN")}
          </div>
          <div><span class="text-text-primary">R</span> = N − D − Z</div>
          <div>
            <span class="text-text-primary">2.73</span> = 1 + 0.65 (Pilfering Strangledome) + 0.54 × 2
            (Despoil)
          </div>
        </div>
        <div class="flex flex-col gap-2.5 font-mono text-xs">
          <div class="flex items-center gap-2">
            <span class="w-28 shrink-0 text-right text-text-primary">zuraMult =</span>
            <div class="flex items-stretch gap-2">
              <svg
                class="w-2.5 shrink-0 text-text-muted"
                viewBox="0 0 10 40"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M9 1 C4 1 5 18 1 20 C5 22 4 39 9 39"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
              </svg>
              <div class="flex flex-col gap-0.5 text-text-secondary">
                <div>
                  <span class="text-text-primary">2.19 (1 + 0.65 + 0.54)</span>; {$t(
                    "arenaEndo.expectedEndoIfNoReave",
                  )}
                </div>
                <div>
                  <span class="text-text-primary">2.73</span>; {$t("arenaEndo.expectedEndoIfReave")}
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span class="w-28 shrink-0 text-right text-text-primary">ModBooster =</span>
            <div class="flex items-stretch gap-2">
              <svg
                class="w-2.5 shrink-0 text-text-muted"
                viewBox="0 0 10 40"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M9 1 C4 1 5 18 1 20 C5 22 4 39 9 39"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
              </svg>
              <div class="flex flex-col gap-0.5 text-text-secondary">
                <div>
                  <span class="text-text-primary">0.80</span>; {$t(
                    "arenaEndo.expectedEndoIfBooster",
                  )}
                </div>
                <div>
                  <span class="text-text-primary">0.40</span>; {$t(
                    "arenaEndo.expectedEndoIfNoBooster",
                  )}
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <span class="w-28 shrink-0 text-right text-text-primary">Missionreward =</span>
            <div class="flex items-stretch gap-2">
              <svg
                class="w-2.5 shrink-0 text-text-muted"
                viewBox="0 0 10 60"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M9 1 C4 1 5 28 1 30 C5 32 4 59 9 59"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                />
              </svg>
              <div class="flex flex-col gap-0.5 text-text-secondary">
                <div>
                  <span class="text-text-primary">0</span>; {$t("arenaEndo.expectedEndoIfCache")}
                </div>
                <div>
                  <span class="text-text-primary">224.5</span>; {$t(
                    "arenaEndo.expectedEndoIfNoCache",
                  )}
                </div>
                <div>
                  <span class="text-text-primary">55</span>; {$t(
                    "arenaEndo.expectedEndoIfNoCredits",
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
        <div
          class="flex flex-col gap-1 border-t border-border-subtle pt-2 font-mono text-xs text-text-secondary"
        >
          <div>
            <span class="text-text-primary">57.236</span> ({$t(
              "arenaEndo.expectedEndoDropNormal",
            )}): 50 × 75.88% + 80 × 24.12%
          </div>
          <div>
            <span class="text-text-primary">29.579</span> ({$t(
              "arenaEndo.expectedEndoDropDhurnam",
            )}): 0 × 45.83% (Silent Battery) + 50 × 45.83% + 80 × 8.33%
          </div>
        </div>
        <div class="flex justify-end">
          <ThemedButton onClick={() => (expectedEndoInfoOpen = false)}
            >{$t("common.close")}</ThemedButton
          >
        </div>
      </div>
    </div>
  {/if}
</div>
