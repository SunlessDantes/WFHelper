import { normalizeRankFilter, resolveRankedMaxRank, toFinitePositiveInt } from "./numeric";
import { listingUnitPrice, type UnitPricedListing } from "./wfmOrders";

interface OrderBookPriceEntry extends UnitPricedListing {
  status: string | null;
}

/** Lowest per-item price among sell listings whose seller status is "ingame". */
export function lowestIngameSellPrice(entries: readonly OrderBookPriceEntry[]): number | null {
  let lowest = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (entry.status !== "ingame") continue;
    const price = listingUnitPrice(entry);
    if (price < lowest) lowest = price;
  }
  if (!Number.isFinite(lowest)) return null;
  return Math.min(99_999, Math.max(1, Math.round(lowest)));
}

/** Clamps a positive owned count into the valid WFM order quantity range [1, 999]. */
export function clampSellOrderQuantity(amount: number | null | undefined): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 1) return null;
  return Math.min(999, Math.floor(amount));
}

/** Resolves the max rank for a ranked item, falling back to book entries or group default. */
export function resolveOrderBookMaxRank(
  itemMaxRank: unknown,
  inventoryGroup: string | null | undefined,
  entries: readonly { rank: number | null }[] = [],
): number {
  const fromItem = toFinitePositiveInt(itemMaxRank);
  if (fromItem != null) {
    return normalizeRankFilter(fromItem) ?? resolveRankedMaxRank(inventoryGroup);
  }
  let highestSeen = 0;
  for (const entry of entries) {
    const rank = toFinitePositiveInt(entry.rank);
    if (rank != null && rank > highestSeen) highestSeen = rank;
  }
  if (highestSeen > 0) {
    return normalizeRankFilter(highestSeen) ?? resolveRankedMaxRank(inventoryGroup);
  }
  return resolveRankedMaxRank(inventoryGroup);
}

/** Filters orderbook entries to in-game sellers/buyers when enabled, hiding online and offline rows. */
export function filterOrderBookByStatus<T extends { status: string | null }>(
  entries: readonly T[],
  inGameOnly: boolean,
): T[] {
  if (!inGameOnly) return [...entries];
  return entries.filter((entry) => entry.status === "ingame");
}

/** Resolves the active orderbook rank filter: null means all ranks ordered by price. */
export function resolveOrderBookRequestRank(options: {
  isRanked: boolean;
  selectedRank: string;
  maxedOnly: boolean;
  maxRank: number;
}): number | null {
  if (!options.isRanked) return null;
  if (options.maxedOnly) {
    return options.maxRank > 0 ? options.maxRank : null;
  }
  const normalized = normalizeRankFilter(options.selectedRank);
  if (normalized == null) return null;
  return Math.max(0, Math.min(normalized, options.maxRank));
}
