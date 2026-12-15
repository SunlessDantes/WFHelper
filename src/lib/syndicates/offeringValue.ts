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
  getLookupByGameRef,
  shouldHydrateMetrics,
  type InventoryBaseItem,
  type ItemMetrics,
} from "../inventoryMarket.js";
import {
  deriveGroup,
  isCatalogListedRankedItem,
  resolveItem,
} from "../inventory/itemClassification.js";
import { normalizeRank } from "../inventory/rankExtraction.js";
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
 * Highest value first. Items without a value keep their incoming order after the
 * priced ones, and equal values keep theirs too. "rank" returns the order untouched.
 */
export function sortOfferingsByValue<T>(
  items: readonly T[],
  sort: OfferingSort,
  valueOf: (item: T) => OfferingValue | undefined,
): T[] {
  if (sort === "rank") return [...items];
  const decorated = items.map((item, index) => ({
    item,
    index,
    key: sortKey(valueOf(item), sort),
  }));
  decorated.sort((a, b) => {
    if (a.key === null || b.key === null) {
      if (a.key === b.key) return a.index - b.index;
      return a.key === null ? 1 : -1;
    }
    return b.key - a.key || a.index - b.index;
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
  const parsed = [];
  const seen = new Set<string>();
  for (const item of items) {
    const path = offeringKey(item);
    const entry = db[path];
    if (!entry?.name || seen.has(path)) continue;
    seen.add(path);

    let group = deriveGroup("", path, entry, resolveItem(path, db));
    if (group === "misc" && "category" in item && isRankedGroup(item.category))
      group = item.category as "mods" | "arcanes";
    const { maxRank } = normalizeRank({}, group, entry);
    const marketListed = getLookupByGameRef(path, wfmLookup) !== null;
    parsed.push({
      ...buildParsedItemFromDb(path, entry, noOwnership),
      inventoryGroup: group,
      maxRank,
      amount: 0,
      inventoryKey: metricKey(path, group, maxRank),
      tradable: entry.tradable === true || isCatalogListedRankedItem(group, marketListed),
    });
  }
  return buildBaseInventoryItems(parsed, "everything", wfmLookup, {}, {});
}

/** The rows whose price the controller should fetch. */
export function hydratableOfferings(rows: readonly InventoryBaseItem[]): InventoryBaseItem[] {
  return rows.filter((row) => shouldHydrateMetrics(row));
}

/** Value of every priced item by offering key; an item absent from the map has no market. */
export function offeringValues(
  items: readonly PricedItem[],
  rows: readonly InventoryBaseItem[],
  metrics: Record<string, ItemMetrics>,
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
    values.set(key, {
      plat,
      perThousand: platPerThousandStanding(plat, item.standingCost) ?? null,
      // hasPrice flips once the fetch settles, with or without a number.
      loading: plat === null && metric?.hasPrice !== true,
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
