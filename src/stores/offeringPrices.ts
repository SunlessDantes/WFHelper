import { derived, type Readable } from "svelte/store";

import { startupPriceCacheReady } from "../lib/startupLoader.js";
import type { OfferingPriceSource } from "../lib/syndicates/offeringValue.js";
import { wfmItems } from "./data.js";
import { getCachedMedian } from "./hydration/hydrationCacheHelpers.js";
import { priceCacheRevision } from "./pricing.js";

/**
 * The renderer's price cache as the Offerings read it. It emits again whenever the
 * startup load finishes, the market catalog arrives, or the cache takes new prices,
 * so a value derived from it re-reads the cache. Nothing here asks the market.
 */
export const offeringPriceSource: Readable<OfferingPriceSource> = derived(
  [startupPriceCacheReady, wfmItems, priceCacheRevision],
  ([ready, catalog]): OfferingPriceSource => ({
    // Until the catalog is in a row has no slug to look up, so it is not a dash yet.
    loaded: ready && Object.keys(catalog).length > 0,
    priceOf: getCachedMedian,
  }),
);
