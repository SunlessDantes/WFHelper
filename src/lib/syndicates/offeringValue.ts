import { storeItemPath } from "../../../config/shared/itemPath.js";
import { isRankedGroup } from "../../../config/shared/numeric.js";
import type {
  SyndicateOffering,
  SyndicateVendorItem,
} from "../../../config/shared/syndicateWikiTypes.js";
import type { ItemDbEntry } from "../../types/inventory.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import {
  buildBaseInventoryItems,
  buildInventoryViewItems,
  shouldHydrateMetrics,
  type InventoryBaseItem,
  type ItemMetrics,
} from "../inventoryMarket.js";
import { deriveGroup, isCatalogTradable, resolveItem } from "../inventory/itemClassification.js";
import { normalizeRank } from "../inventory/rankExtraction.js";
import { gameRefKey, marketGameRefSet } from "../marketNaming.js";
import { buildParsedItemFromDb } from "../parsedItemFromDb.js";

export type OfferingSort = "rank" | "plat" | "platPerStanding";

/** Order of the toolbar control; also the allow-list a saved choice degrades from. */
export const OFFERING_SORTS: readonly OfferingSort[] = ["rank", "plat", "platPerStanding"];

type PricedItem = SyndicateOffering | SyndicateVendorItem;

/** What a row shows for the market value of the item it sells. */
export interface OfferingValue {
  /** Platinum for what one purchase delivers, null while unknown. */
  plat: number | null;
  /** Platinum per thousand standing spent, null without a price or a standing cost. */
  perThousand: number | null;
  /** The price is still on its way, so the row shows a placeholder rather than a dash. */
  loading: boolean;
}

export function offeringKey(item: Pick<PricedItem, "itemType" | "storeItem">): string {
  return storeItemPath(item.itemType || item.storeItem);
}

/** Platinum earned per 1,000 standing spent; undefined when the cost is zero or unknown. */
export function platPerThousandStanding(
  plat: number | null | undefined,
  standingCost: number | null | undefined,
): number | undefined {
  if (plat == null || !Number.isFinite(plat)) return undefined;
  if (standingCost == null || !Number.isFinite(standingCost) || standingCost <= 0) return undefined;
  return (plat / standingCost) * 1000;
}

function sortKey(value: OfferingValue | undefined, sort: OfferingSort): number | null {
  if (sort === "plat") return value?.plat ?? null;
  if (sort === "platPerStanding") return value?.perThousand ?? null;
  return null;
}

/**
 * Highest value first, after the priced ones come the items without a value.
 * Unpriced items and equal values are ordered by required rank, lowest first
 * and "no rank" before rank 0, then by their incoming (export) order.
 * "rank" returns the order untouched.
 */
export function sortOfferingsByValue<T>(
  items: readonly T[],
  sort: OfferingSort,
  valueOf: (item: T) => OfferingValue | undefined,
  rankOf: (item: T) => number | null | undefined = () => null,
): T[] {
  if (sort === "rank") return [...items];
  const decorated = items.map((item, index) => ({
    item,
    index,
    key: sortKey(valueOf(item), sort),
    rank: rankOf(item) ?? -1,
  }));
  decorated.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key !== b.key) return a.key === null ? 1 : -1;
    } else if (a.key !== b.key) {
      return b.key - a.key;
    }
    return a.rank - b.rank || a.index - b.index;
  });
  return decorated.map(({ item }) => item);
}

/** Mods and arcanes are keyed per rank in the inventory; share that key to share its prices. */
function metricKey(path: string, group: string, maxRank: number): string {
  return isRankedGroup(group) ? `${path}#r0m${maxRank}` : path;
}

/**
 * The inventory's own market rows for what the syndicate sells, so the Inventory's
 * price pipeline resolves their slug, rank and tradability. Items the item database
 * does not know have no way to be priced and are left out.
 */
export function offeringMarketItems(
  items: readonly PricedItem[],
  db: Record<string, ItemDbEntry>,
  wfmLookup: WfmItemsLookup,
): InventoryBaseItem[] {
  const noOwnership = new Map<string, number>();
  // The catalog's own game references, as the Inventory reads them.
  const marketGameRefs = marketGameRefSet(wfmLookup);
  const parsed = [];
  const seen = new Set<string>();
  for (const item of items) {
    const path = offeringKey(item);
    const entry = db[path];
    if (!entry?.name || seen.has(path)) continue;
    seen.add(path);

    const resolved = resolveItem(path, db);
    let group = deriveGroup("", path, entry, resolved);
    if (group === "misc" && "category" in item && isRankedGroup(item.category))
      group = item.category as "mods" | "arcanes";
    const { maxRank } = normalizeRank({}, group, entry);
    const marketListed = marketGameRefs.has(gameRefKey(path));
    parsed.push({
      ...buildParsedItemFromDb(path, entry, noOwnership),
      inventoryGroup: group,
      maxRank,
      amount: 0,
      inventoryKey: metricKey(path, group, maxRank),
      // The same rule as the Inventory: the catalog decides for recipe paths.
      tradable: isCatalogTradable({
        internalName: path,
        group,
        marketListed,
        catalogLoaded: marketGameRefs.size > 0,
        fallback: entry.tradable ?? resolved.isPrime ?? false,
      }),
    });
  }
  return buildBaseInventoryItems(parsed, "everything", wfmLookup, {}, {});
}

/** The rows whose price the controller should fetch. */
function hydratableOfferings(rows: readonly InventoryBaseItem[]): InventoryBaseItem[] {
  return rows.filter((row) => shouldHydrateMetrics(row));
}

/** Rows asked for at once; the Inventory prefetches this many visible cards. */
export const OFFERING_BATCH_SIZE = 42;
/** Most rows one list asks the market for: the Inventory's visible and background prefetch. */
export const OFFERING_REQUEST_LIMIT = OFFERING_BATCH_SIZE + 210;

/** What the price queue is asked for: the rank-0 price only, the one a row shows. */
export const OFFERING_PRICE_NEEDS = {
  price: true,
  ducats: false,
  orders: false,
  network: true,
  rankZeroOnly: true,
} as const;

/**
 * The rows to price, in the order the list shows them, so what the player sees is
 * priced first. Only rows on the list are asked for, never more than the limit.
 */
export function planOfferingRequests(
  rows: readonly InventoryBaseItem[],
  shownKeys: readonly string[],
  limit = OFFERING_REQUEST_LIMIT,
): InventoryBaseItem[] {
  const byKey = new Map<string, InventoryBaseItem>();
  for (const row of hydratableOfferings(rows)) byKey.set(row.uniqueName ?? row.internalName, row);
  const plan: InventoryBaseItem[] = [];
  for (const key of shownKeys) {
    const row = byKey.get(key);
    if (!row) continue;
    byKey.delete(key);
    plan.push(row);
    if (plan.length >= limit) break;
  }
  return plan;
}

/** How far a request has got, per offering key. */
interface OfferingPriceStatus {
  /** Keys that are queued or done; a key outside the set has not been asked for. */
  requested?: ReadonlySet<string>;
  /** Keys whose price kept failing; they show the settled "no value" dash. */
  gaveUp?: ReadonlySet<string>;
}

/** Value of every priced item by offering key; an item absent from the map has no market. */
export function offeringValues(
  items: readonly PricedItem[],
  rows: readonly InventoryBaseItem[],
  metrics: Record<string, ItemMetrics>,
  status: OfferingPriceStatus = {},
): Map<string, OfferingValue> {
  const priced = new Map<string, InventoryBaseItem & { platinum: number | null }>();
  const views = buildInventoryViewItems([...rows], metrics);
  for (const view of views) priced.set(view.uniqueName ?? view.internalName, view);
  const hydratable = new Set(
    hydratableOfferings(rows).map((row) => row.uniqueName ?? row.internalName),
  );

  const values = new Map<string, OfferingValue>();
  for (const item of items) {
    const key = offeringKey(item);
    if (values.has(key) || !hydratable.has(key)) continue;
    const view = priced.get(key);
    const unit = view?.platinum ?? null;
    const metric = metrics[view?.internalName ?? ""];
    const quantity = "quantity" in item && item.quantity > 0 ? item.quantity : 1;
    const plat = unit === null ? null : unit * quantity;
    // Nobody has asked for this one's price (it is off the list or past the cap).
    if (plat === null && status.requested && !status.requested.has(key)) continue;
    values.set(key, {
      plat,
      perThousand: platPerThousandStanding(plat, item.standingCost) ?? null,
      // hasPrice flips once the fetch settles, with or without a number.
      loading: plat === null && metric?.hasPrice !== true && !status.gaveUp?.has(key),
    });
  }
  return values;
}

export function formatPerThousand(value: number, locale = "en"): string {
  return value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** Same rule as the rank groups: Simaris has no ladder, so nothing on it is locked. */
export function isOfferingLocked(
  requiredRank: number | null,
  hasLadder: boolean,
  playerRank: number | null,
): boolean {
  return hasLadder && requiredRank !== null && playerRank !== null && playerRank < requiredRank;
}
