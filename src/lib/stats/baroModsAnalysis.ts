import type { BaroHistory } from "../../../config/shared/baroHistory.js";
import { fallbackNameFromUniqueName } from "../../../config/shared/displayName.js";
import { storeItemPath } from "../../../config/shared/itemPath.js";
import type { RawInventoryData } from "../../types/inventory.js";
import type { ItemDbLookup } from "../../types/ipc.js";
import type { VaultTrader } from "../../types/world.js";
import { activeWindow } from "../format.js";
import { itemLabel } from "../itemLabel.js";

const DAY_MS = 86_400_000;
const BARO_CYCLE_DAYS = 14;
const DUE_SOON_DAYS = 28;
const WATCH_DAYS = 56;
const CONSISTENT_REL_MAD = 0.15;
const MODERATE_REL_MAD = 0.3;
/** Exponential recency decay per interval (half-life ≈ 4.27 intervals). */
const RECENCY_DECAY = 0.85;

export type BaroModPattern = "consistent" | "moderate" | "irregular" | "singleGap" | "insufficient";

export type BaroModReturnStatus =
  | "availableNow"
  | "overdue"
  | "dueSoon"
  | "watch"
  | "lowRisk"
  | "unknown";

export type BaroModSortKey =
  | "urgency"
  | "name"
  | "lastSeen"
  | "medianInterval"
  | "appearances"
  | "pattern"
  | "owned";

export interface BaroModRow {
  uniqueName: string;
  name: string;
  imageUrl: string | null;
  ducats: number | null;
  credits: number | null;
  isPrimed: boolean;
  ownedCount: number;
  appearances: number;
  visitDates: number[];
  intervalsDays: number[];
  lastSeenMs: number;
  daysSinceLastSeen: number;
  minDays: number | null;
  maxDays: number | null;
  avgDays: number | null;
  medianDays: number | null;
  madDays: number | null;
  relMad: number | null;
  estimatedNextMs: number | null;
  daysUntilNext: number | null;
  windowStartMs: number | null;
  windowEndMs: number | null;
  pattern: BaroModPattern;
  status: BaroModReturnStatus;
}

interface BaroModsAnalysisResult {
  rows: BaroModRow[];
  visitCount: number;
  coverageStart: number | null;
  consistentCount: number;
  moderateCount: number;
  irregularCount: number;
  overdueCount: number;
  dueSoonCount: number;
  ownedSellSoonCount: number;
}

interface BaroModFilterOptions {
  query: string;
  pattern: "all" | BaroModPattern;
  status: "all" | "sellSoon" | BaroModReturnStatus;
  ownedOnly: boolean;
  primedOnly: boolean;
  sortBy: BaroModSortKey;
  sortDir: "asc" | "desc";
}

function weightedMedian(values: readonly number[], weights: readonly number[]): number {
  const pairs = values
    .map((value, idx) => ({ value, weight: weights[idx] ?? 0 }))
    .filter((pair) => pair.weight > 0)
    .sort((a, b) => a.value - b.value);
  if (pairs.length === 0) return 0;
  const totalWeight = pairs.reduce((sum, pair) => sum + pair.weight, 0);
  const half = totalWeight / 2;
  let cumulative = 0;
  for (let i = 0; i < pairs.length; i += 1) {
    cumulative += pairs[i].weight;
    if (cumulative >= half) {
      if (Math.abs(cumulative - half) < 1e-12 && i + 1 < pairs.length) {
        return (pairs[i].value + pairs[i + 1].value) / 2;
      }
      return pairs[i].value;
    }
  }
  return pairs[pairs.length - 1].value;
}

function validAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function validModPath(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/Lotus/") && value.length <= 512;
}

export function isBaroMod(uniqueName: string, itemDb: ItemDbLookup): boolean {
  if (!validModPath(uniqueName)) return false;
  const canonical = storeItemPath(uniqueName);
  if (
    canonical.includes("/Upgrades/Mods/") ||
    canonical.includes("/Types/Sentinels/SentinelPrecepts/") ||
    canonical.includes("/Upgrades/CosmeticEnhancers/Peculiars/")
  ) {
    return true;
  }
  const category = itemDb[canonical]?.category ?? itemDb[uniqueName]?.category;
  return category === "Mod" || category === "Mods";
}

function buildModOwnedCounts(inventory: RawInventoryData | null): Map<string, number> {
  const counts = new Map<string, number>();
  if (!inventory) return counts;

  const add = (itemType: unknown, amount: number): void => {
    if (typeof itemType !== "string" || !itemType.startsWith("/Lotus/") || amount <= 0) return;
    const key = storeItemPath(itemType);
    counts.set(key, (counts.get(key) ?? 0) + amount);
  };

  if (Array.isArray(inventory.RawUpgrades)) {
    for (const entry of inventory.RawUpgrades as Array<{
      ItemType?: unknown;
      ItemCount?: unknown;
      Count?: unknown;
    }>) {
      if (!entry) continue;
      const rawCount = "ItemCount" in entry ? entry.ItemCount : entry.Count;
      const qty =
        rawCount === undefined
          ? 1
          : typeof rawCount === "number" && Number.isFinite(rawCount) && rawCount > 0
            ? Math.floor(rawCount)
            : 0;
      add(entry.ItemType, qty);
    }
  }

  if (Array.isArray(inventory.Upgrades)) {
    for (const entry of inventory.Upgrades as Array<{ ItemType?: unknown }>) {
      if (!entry) continue;
      add(entry.ItemType, 1);
    }
  }

  return counts;
}

interface ModAccumulator {
  timestamps: Set<number>;
  latestTs: number;
  ducats: number | null;
  credits: number | null;
  fallbackName: string;
  imageOverride: string | null;
}

function classifyPattern(appearances: number, relMad: number | null): BaroModPattern {
  if (appearances < 2) return "insufficient";
  if (appearances === 2) return "singleGap";
  if (relMad !== null && relMad <= CONSISTENT_REL_MAD) return "consistent";
  if (relMad !== null && relMad <= MODERATE_REL_MAD) return "moderate";
  return "irregular";
}

function classifyStatus(
  availableNow: boolean,
  appearances: number,
  daysUntilNext: number | null,
): BaroModReturnStatus {
  if (availableNow) return "availableNow";
  if (appearances < 2 || daysUntilNext === null) return "unknown";
  if (daysUntilNext <= 0) return "overdue";
  if (daysUntilNext <= DUE_SOON_DAYS) return "dueSoon";
  if (daysUntilNext <= WATCH_DAYS) return "watch";
  return "lowRisk";
}

export function analyzeBaroMods(
  history: BaroHistory | null,
  current: VaultTrader | null | undefined,
  inventory: RawInventoryData | null,
  itemDb: ItemDbLookup,
  nowMs = Date.now(),
): BaroModsAnalysisResult {
  const mods = new Map<string, ModAccumulator>();
  const seenVisitTimes = new Set<number>();
  const ownedCounts = buildModOwnedCounts(inventory);

  const ensureMod = (uniqueName: string): ModAccumulator => {
    let acc = mods.get(uniqueName);
    if (!acc) {
      acc = {
        timestamps: new Set<number>(),
        latestTs: 0,
        ducats: null,
        credits: null,
        fallbackName: "",
        imageOverride: null,
      };
      mods.set(uniqueName, acc);
    }
    return acc;
  };

  const recordItem = (
    rawUniqueName: unknown,
    activationMs: number,
    ducats: unknown,
    credits: unknown,
    fallbackName = "",
    imageOverride: string | null = null,
  ): void => {
    if (!validModPath(rawUniqueName)) return;
    const canonical = storeItemPath(rawUniqueName);
    if (!isBaroMod(canonical, itemDb)) return;
    const acc = ensureMod(canonical);
    acc.timestamps.add(activationMs);
    if (activationMs >= acc.latestTs) {
      acc.latestTs = activationMs;
      const d = validAmount(ducats);
      const c = validAmount(credits);
      if (d !== null || acc.ducats === null) acc.ducats = d;
      if (c !== null || acc.credits === null) acc.credits = c;
    }
    if (fallbackName && !acc.fallbackName) acc.fallbackName = fallbackName;
    if (imageOverride && !acc.imageOverride) acc.imageOverride = imageOverride;
  };

  for (const visit of history?.visits ?? []) {
    if (!Number.isFinite(visit.activation) || visit.activation <= 0) continue;
    seenVisitTimes.add(visit.activation);
    for (const item of visit.items) {
      recordItem(item.uniqueName, visit.activation, item.ducats, item.credits);
    }
  }

  const activeNow = activeWindow(current?.activation, current?.expiry, nowMs);
  const currentActivationMs = Date.parse(current?.activation ?? "");
  const availableNowSet = new Set<string>();
  if (activeNow && Number.isFinite(currentActivationMs) && currentActivationMs > 0) {
    seenVisitTimes.add(currentActivationMs);
    for (const offer of current?.inventory ?? []) {
      if (!validModPath(offer?.uniqueName)) continue;
      const canonical = storeItemPath(offer.uniqueName);
      if (!isBaroMod(canonical, itemDb)) continue;
      availableNowSet.add(canonical);
      recordItem(
        canonical,
        currentActivationMs,
        offer.ducats,
        offer.credits,
        typeof offer.item === "string" ? offer.item.trim() : "",
        typeof offer.imageOverride === "string" && offer.imageOverride ? offer.imageOverride : null,
      );
    }
  }

  let consistentCount = 0;
  let moderateCount = 0;
  let irregularCount = 0;
  let overdueCount = 0;
  let dueSoonCount = 0;
  let ownedSellSoonCount = 0;

  const rows: BaroModRow[] = [];
  for (const [uniqueName, acc] of mods.entries()) {
    const visitDates = [...acc.timestamps].sort((a, b) => a - b);
    const appearances = visitDates.length;
    if (appearances === 0) continue;

    const intervalsDays: number[] = [];
    for (let i = 1; i < visitDates.length; i += 1) {
      intervalsDays.push(Math.round((visitDates[i] - visitDates[i - 1]) / DAY_MS));
    }

    const lastSeenMs = visitDates[visitDates.length - 1];
    const daysSinceLastSeen = Math.max(0, Math.round((nowMs - lastSeenMs) / DAY_MS));

    let minDays: number | null = null;
    let maxDays: number | null = null;
    let avgDays: number | null = null;
    let medianDays: number | null = null;
    let madDays: number | null = null;
    let relMad: number | null = null;
    let estimatedNextMs: number | null = null;
    let daysUntilNext: number | null = null;
    let windowStartMs: number | null = null;
    let windowEndMs: number | null = null;

    if (intervalsDays.length > 0) {
      minDays = Math.min(...intervalsDays);
      maxDays = Math.max(...intervalsDays);
      avgDays = Math.round(intervalsDays.reduce((sum, gap) => sum + gap, 0) / intervalsDays.length);
      const weights = intervalsDays.map(
        (_, idx) => RECENCY_DECAY ** (intervalsDays.length - 1 - idx),
      );
      const rawMedian = weightedMedian(intervalsDays, weights);
      const rawMad = weightedMedian(
        intervalsDays.map((gap) => Math.abs(gap - rawMedian)),
        weights,
      );
      medianDays = Math.round(rawMedian);
      madDays = Math.round(rawMad);
      relMad = rawMedian > 0 ? Math.round((rawMad / rawMedian) * 100) / 100 : 1;

      estimatedNextMs = lastSeenMs + medianDays * DAY_MS;
      daysUntilNext = Math.round((estimatedNextMs - nowMs) / DAY_MS);
      const halfWindow = Math.max(BARO_CYCLE_DAYS, madDays);
      windowStartMs = lastSeenMs + Math.max(BARO_CYCLE_DAYS, medianDays - halfWindow) * DAY_MS;
      windowEndMs = lastSeenMs + (medianDays + halfWindow) * DAY_MS;
    }

    const pattern = classifyPattern(appearances, relMad);
    const status = classifyStatus(availableNowSet.has(uniqueName), appearances, daysUntilNext);
    const db = itemDb[uniqueName];
    const name = itemLabel(db) || acc.fallbackName || fallbackNameFromUniqueName(uniqueName);
    const ownedCount = ownedCounts.get(uniqueName) ?? 0;

    if (pattern === "consistent") consistentCount += 1;
    else if (pattern === "moderate") moderateCount += 1;
    else if (pattern === "irregular") irregularCount += 1;

    if (status === "overdue") overdueCount += 1;
    else if (status === "dueSoon") dueSoonCount += 1;

    if (ownedCount > 0 && (status === "overdue" || status === "dueSoon")) {
      ownedSellSoonCount += 1;
    }

    rows.push({
      uniqueName,
      name,
      imageUrl: acc.imageOverride || db?.imageUrl || null,
      ducats: acc.ducats,
      credits: acc.credits,
      isPrimed: /^primed\b/i.test(name),
      ownedCount,
      appearances,
      visitDates,
      intervalsDays,
      lastSeenMs,
      daysSinceLastSeen,
      minDays,
      maxDays,
      avgDays,
      medianDays,
      madDays,
      relMad,
      estimatedNextMs,
      daysUntilNext,
      windowStartMs,
      windowEndMs,
      pattern,
      status,
    });
  }

  let coverageStart = history?.coverageStart ?? null;
  if (coverageStart === null && seenVisitTimes.size > 0) {
    coverageStart = Math.min(...seenVisitTimes);
  }

  return {
    rows,
    visitCount: seenVisitTimes.size,
    coverageStart,
    consistentCount,
    moderateCount,
    irregularCount,
    overdueCount,
    dueSoonCount,
    ownedSellSoonCount,
  };
}

const URGENCY_RANK: Readonly<Record<BaroModReturnStatus, number>> = {
  overdue: 0,
  dueSoon: 1,
  watch: 2,
  lowRisk: 3,
  availableNow: 4,
  unknown: 5,
};

const PATTERN_RANK: Readonly<Record<BaroModPattern, number>> = {
  consistent: 0,
  moderate: 1,
  irregular: 2,
  singleGap: 3,
  insufficient: 4,
};

export function filterAndSortBaroMods(
  rows: readonly BaroModRow[],
  opts: BaroModFilterOptions,
): BaroModRow[] {
  const needle = opts.query.trim().toLocaleLowerCase();
  const filtered = rows.filter((row) => {
    if (needle && !row.name.toLocaleLowerCase().includes(needle)) return false;
    if (opts.pattern !== "all" && row.pattern !== opts.pattern) return false;
    if (opts.status === "sellSoon") {
      if (row.status !== "overdue" && row.status !== "dueSoon") return false;
    } else if (opts.status !== "all" && row.status !== opts.status) {
      return false;
    }
    if (opts.ownedOnly && row.ownedCount <= 0) return false;
    if (opts.primedOnly && !row.isPrimed) return false;
    return true;
  });

  const dir = opts.sortDir === "asc" ? 1 : -1;
  return [...filtered].sort((a, b) => {
    let cmp: number;
    switch (opts.sortBy) {
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "lastSeen":
        cmp = a.lastSeenMs - b.lastSeenMs;
        break;
      case "medianInterval":
        cmp =
          (a.medianDays ?? Number.POSITIVE_INFINITY) - (b.medianDays ?? Number.POSITIVE_INFINITY);
        break;
      case "appearances":
        cmp = a.appearances - b.appearances;
        break;
      case "pattern":
        cmp = PATTERN_RANK[a.pattern] - PATTERN_RANK[b.pattern];
        break;
      case "owned":
        cmp = a.ownedCount - b.ownedCount;
        break;
      case "urgency":
      default: {
        cmp = URGENCY_RANK[a.status] - URGENCY_RANK[b.status];
        if (cmp === 0) {
          const da = a.daysUntilNext ?? Number.POSITIVE_INFINITY;
          const db = b.daysUntilNext ?? Number.POSITIVE_INFINITY;
          cmp = da - db;
        }
        break;
      }
    }
    if (cmp !== 0) return cmp * dir;
    return a.name.localeCompare(b.name);
  });
}
