import type { InventoryBaseItem } from "../lib/inventoryMarket.js";
import { hydratableOfferings } from "../lib/syndicates/offeringValue.js";
import type { WfmItemsLookup } from "../types/ipc.js";
import { getInventoryHydrationController } from "./inventoryHydration.js";

// The Inventory's price pipeline: one queue, one metrics store, shared across views.
const hydration = getInventoryHydrationController();

export const offeringMetrics = hydration.metricsByKey;

/** Asks the Inventory's hydration queue for the prices of what the syndicate sells. */
export function requestOfferingPrices(
  rows: readonly InventoryBaseItem[],
  wfmLookup: WfmItemsLookup,
): void {
  const wanted = hydratableOfferings(rows);
  if (wanted.length === 0) return;
  // Leaving the Inventory pauses the queue; the Market view wakes it the same way.
  hydration.resume();
  hydration.enqueue(wanted, wfmLookup, {
    price: true,
    ducats: false,
    orders: false,
    network: true,
  });
}
