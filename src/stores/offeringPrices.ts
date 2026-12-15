import {
  createOfferingPriceSession,
  type OfferingPriceSession,
} from "../lib/syndicates/offeringPriceSession.js";
import { getInventoryHydrationController } from "./inventoryHydration.js";
import { PRICE_TRANSIENT_RETRY_MS } from "./hydration/hydrationTypes.js";

// The Inventory's price pipeline: one queue, one metrics store, shared across views.
const hydration = getInventoryHydrationController();

export const offeringMetrics = hydration.metricsByKey;

/** A price session on the Inventory's queue; a view makes one on mount and disposes it. */
export function createOfferingPrices(): OfferingPriceSession {
  return createOfferingPriceSession({
    metrics: hydration.metricsByKey,
    // Leaving the Inventory pauses the queue; the session wakes it before it asks.
    enqueue: hydration.enqueue,
    cancel: hydration.cancel,
    resume: hydration.resume,
    // A second past the cooldown, so the retry is not turned away by it.
    retryDelayMs: PRICE_TRANSIENT_RETRY_MS + 1_000,
    maxRetries: 3,
  });
}
