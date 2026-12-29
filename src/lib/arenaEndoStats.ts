import {
  effectiveArenaEndoModifier,
  type ArenaEndoModifier,
  type ArenaEndoOutcome,
  type ArenaEndoRole,
  type ArenaEndoRunRecord,
} from "../../config/shared/arenaEndoTypes.js";

export interface ArenaEndoFilters {
  role: "all" | ArenaEndoRole;
  outcome: "all" | ArenaEndoOutcome;
  modifier: "all" | ArenaEndoModifier;
  tag: string;
  showDuplicates: boolean;
}

interface ArenaEndoBenchmarkResult {
  bucketKey: string;
  sampleSize: number;
  medianEndo: number;
  deltaPct: number;
  percentile: number;
}

interface ArenaEndoSummaryStats {
  totalRuns: number;
  completedRuns: number;
  reinRuns: number;
  nonReinRuns: number;
  avgDurationSec: number | null;
  avgEndo: number | null;
  avgEndoPerMin: number | null;
  avgWaveEfficiencyDelta: number | null;
}

export function arenaEndoStratTag(
  run: Pick<ArenaEndoRunRecord, "loadoutAudit" | "endoStyle">,
): string {
  const custom = run.endoStyle?.trim();
  if (custom) return custom;
  const audit = run.loadoutAudit;
  if (!audit) return "";
  if (audit.hasReave) return "Reave Khora";
  if (audit.hasAkariusRipkas) return "Akarius + Ripkas";
  if (audit.hasPrismaSkana) return "Prisma Skana";
  return "";
}

export function arenaEndoBucketKey(
  run: Pick<ArenaEndoRunRecord, "mode" | "spawns" | "loadoutAudit" | "endoStyle">,
): string {
  const champs = run.spawns?.totalChamps ?? "?";
  const zuras = run.spawns?.zuraCount ?? "?";
  return `${run.mode}|${champs}|${zuras}|${arenaEndoStratTag(run).toLowerCase() || "default"}`;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function arenaEndoBenchmark(
  run: ArenaEndoRunRecord,
  allRuns: readonly ArenaEndoRunRecord[],
): ArenaEndoBenchmarkResult | null {
  const endo = run.ocr?.endoTotal;
  if (run.outcome !== "SUCCEEDED" || endo === undefined || !Number.isFinite(endo)) {
    return null;
  }

  const bucketKey = arenaEndoBucketKey(run);
  const peers = allRuns
    .filter(
      (candidate) =>
        candidate.duplicateOf === undefined &&
        candidate.outcome === "SUCCEEDED" &&
        candidate.ocr?.endoTotal !== undefined &&
        arenaEndoBucketKey(candidate) === bucketKey,
    )
    .map((candidate) => candidate.ocr!.endoTotal!);

  if (peers.length === 0) return null;

  const med = median(peers);
  const deltaPct = med > 0 ? Math.round(((endo - med) / med) * 1000) / 10 : 0;
  const atOrBelow = peers.filter((value) => value <= endo).length;
  const percentile = Math.round((atOrBelow / peers.length) * 100);

  return {
    bucketKey,
    sampleSize: peers.length,
    medianEndo: Math.round(med),
    deltaPct,
    percentile,
  };
}

export function arenaEndoFilterRuns(
  runs: readonly ArenaEndoRunRecord[],
  filters: ArenaEndoFilters,
): ArenaEndoRunRecord[] {
  const tagNeedle = filters.tag.trim().toLocaleLowerCase();
  return runs.filter((run) => {
    if (!filters.showDuplicates && run.duplicateOf !== undefined) return false;
    if (filters.role !== "all" && run.role !== filters.role) return false;
    if (filters.outcome !== "all" && run.outcome !== filters.outcome) return false;
    if (filters.modifier !== "all" && effectiveArenaEndoModifier(run) !== filters.modifier) {
      return false;
    }
    if (tagNeedle && !(run.tags ?? []).some((t) => t.toLocaleLowerCase() === tagNeedle)) {
      return false;
    }
    return true;
  });
}

export function arenaEndoSummaryStats(runs: readonly ArenaEndoRunRecord[]): ArenaEndoSummaryStats {
  const completed = runs.filter((r) => r.outcome === "SUCCEEDED");
  const reinRuns = runs.filter((r) => r.mode === "REIN").length;
  const nonReinRuns = runs.filter((r) => r.mode === "NON_REIN").length;

  const avgDurationSec =
    completed.length > 0
      ? completed.reduce((acc, r) => acc + r.durationSec, 0) / completed.length
      : null;

  const withEndo = completed.filter((r) => r.ocr?.endoTotal !== undefined);
  const avgEndo =
    withEndo.length > 0
      ? Math.round(withEndo.reduce((acc, r) => acc + r.ocr!.endoTotal!, 0) / withEndo.length)
      : null;

  const withEndoRate = withEndo.filter((r) => r.durationSec > 0);
  const avgEndoPerMin =
    withEndoRate.length > 0
      ? Math.round(
          withEndoRate.reduce((acc, r) => acc + r.ocr!.endoTotal! / (r.durationSec / 60), 0) /
            withEndoRate.length,
        )
      : null;

  const withEfficiency = completed.filter(
    (r) => r.spawns !== undefined && r.spawns.optimalWaveCount > 0,
  );
  const avgWaveEfficiencyDelta =
    withEfficiency.length > 0
      ? Math.round(
          (withEfficiency.reduce((acc, r) => acc + r.spawns!.waveEfficiencyDelta, 0) /
            withEfficiency.length) *
            100,
        ) / 100
      : null;

  return {
    totalRuns: runs.length,
    completedRuns: completed.length,
    reinRuns,
    nonReinRuns,
    avgDurationSec,
    avgEndo,
    avgEndoPerMin,
    avgWaveEfficiencyDelta,
  };
}

const NORMAL_EXECUTIONER_ENDO_PER_DROP = 57.236;
const DHURNAM_ENDO_PER_DROP = 29.579;
const BOOSTER_MOD_DROP_CHANCE = 0.8;
const BASE_MOD_DROP_CHANCE = 0.4;
const EOM_ENDO_REWARD_AMOUNT = 250;
const EOM_ENDO_REWARD_CHANCE = 0.22;
const EOM_CREDIT_CACHE_CHANCE = 0.755;
const EOM_REWARD_UNCONDITIONAL_EV = EOM_ENDO_REWARD_AMOUNT * EOM_ENDO_REWARD_CHANCE;
const EOM_REWARD_NO_CACHE_EV =
  EOM_ENDO_REWARD_AMOUNT * (EOM_ENDO_REWARD_CHANCE / (1 - EOM_CREDIT_CACHE_CHANCE));

/** Infer whether the 5,000 Credits Cache dropped from SP Vodyanoi MISSION_REWARD_CREDITS.
 *  Base credits are 9,400 (47 × 200); with the 5,000 cache they are 14,400 (72 × 200). */
export function detectCreditCacheDrop(credits: number | undefined): boolean | null {
  if (credits === undefined || !Number.isFinite(credits) || credits <= 0) return null;
  const rounded = Math.round(credits);
  if (rounded >= 4700 && rounded % 47 === 0) return false;
  if (rounded >= 14400 && rounded % 900 === 0 && rounded % 47 !== 0) return true;
  return null;
}

interface ArenaEndoExpectedResult {
  expected: number;
  low: number;
  high: number;
  effectiveKills: number;
  dhurnamKills: number;
  zuraKills: number;
  missionRewardEndo: number;
  creditCacheDropped: boolean | null;
  deltaPct: number | null;
}

export function estimateHostExpectedEndo(
  run: Pick<
    ArenaEndoRunRecord,
    | "role"
    | "outcome"
    | "boosterDetectedLocal"
    | "missionRewardCredits"
    | "loadoutAudit"
    | "spawns"
    | "ocr"
  >,
): ArenaEndoExpectedResult | null {
  if (run.role !== "HOST" || run.outcome !== "SUCCEEDED") return null;

  const totalChamps = run.spawns?.totalChamps ?? 0;
  const effectiveKills =
    totalChamps > 0 ? totalChamps : Math.max(0, 25 - (run.spawns?.minBuggedKills ?? 0));
  const waves = run.spawns?.waves ?? [];
  const rawDhurnam =
    waves.length > 0
      ? waves.reduce(
          (sum, wave) =>
            sum + wave.archetypes.filter((archetype) => archetype === "Dhurnam").length,
          0,
        )
      : (run.spawns?.dhurnamCount ?? 0);
  const rawZura =
    waves.length > 0
      ? waves.reduce(
          (sum, wave) => sum + wave.archetypes.filter((archetype) => archetype === "Zura").length,
          0,
        )
      : (run.spawns?.zuraCount ?? 0);
  const dhurnamKills = Math.min(effectiveKills, rawDhurnam);
  const zuraKills = Math.min(effectiveKills - dhurnamKills, rawZura);
  const normalKills = effectiveKills - dhurnamKills - zuraKills;

  const audit = run.loadoutAudit;
  const pilfer = audit?.pilferingDome ? 0.65 : 0;
  const desecrate = (audit?.despoilCount ?? 0) > 0 ? 0.54 : 0;
  // Without Reave, Skana and Ripkas are treated identically (2 parts for normal/Dhurnam, 1 for Zura).
  // When Khora brings Reave she also brings Ripkas, so Zura gets 2 parts as well.
  const standardMult = 1 + pilfer + desecrate * 2;
  const zuraMult = 1 + pilfer + desecrate * (audit?.hasReave ? 2 : 1);
  const modDropChance = run.boosterDetectedLocal ? BOOSTER_MOD_DROP_CHANCE : BASE_MOD_DROP_CHANCE;

  const enemyEndo =
    modDropChance *
    (normalKills * NORMAL_EXECUTIONER_ENDO_PER_DROP * standardMult +
      dhurnamKills * DHURNAM_ENDO_PER_DROP * standardMult +
      zuraKills * NORMAL_EXECUTIONER_ENDO_PER_DROP * zuraMult);

  const creditCacheDropped = detectCreditCacheDrop(run.missionRewardCredits);
  const missionRewardEndo =
    creditCacheDropped === true
      ? 0
      : creditCacheDropped === false
        ? EOM_REWARD_NO_CACHE_EV
        : EOM_REWARD_UNCONDITIONAL_EV;

  const expected = Math.round(enemyEndo + missionRewardEndo);
  const low = Math.round(expected * 0.85);
  const high = Math.round(expected * 1.15);
  const deltaPct =
    run.ocr?.endoTotal !== undefined && expected > 0
      ? Math.round(((run.ocr.endoTotal - expected) / expected) * 1000) / 10
      : null;

  return {
    expected,
    low,
    high,
    effectiveKills,
    dhurnamKills,
    zuraKills,
    missionRewardEndo: Math.round(missionRewardEndo * 100) / 100,
    creditCacheDropped,
    deltaPct,
  };
}

export function formatArenaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  if (mins === 0) return `${secs.toFixed(1)}s`;
  return `${mins}m ${secs.toFixed(0).padStart(2, "0")}s`;
}
