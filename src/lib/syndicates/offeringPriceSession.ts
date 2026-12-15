import { writable, type Readable } from "svelte/store";

import type { InventoryBaseItem, ItemMetrics, MetricNeeds } from "../inventoryMarket.js";
import type { WfmItemsLookup } from "../../types/ipc.js";
import {
  OFFERING_BATCH_SIZE,
  OFFERING_PRICE_NEEDS,
  planOfferingRequests,
} from "./offeringValue.js";

/** What the session needs from the price queue; the Inventory's controller supplies it. */
export interface OfferingPriceDeps {
  metrics: Readable<Record<string, ItemMetrics>>;
  enqueue: (
    items: InventoryBaseItem[],
    lookup: WfmItemsLookup,
    needs: MetricNeeds,
    owner: string,
  ) => void;
  /** Withdraw what this owner queued and the queue has not started. */
  cancel: (owner: string) => void;
  resume: () => void;
  /** How long a failed price stays on cooldown before the queue will try it again. */
  retryDelayMs: number;
  /** Retries per row before it settles on "no value". */
  maxRetries: number;
}

export interface OfferingPriceSession {
  /** Offering keys whose price is queued or done; any other key has not been asked for. */
  requested: Readable<ReadonlySet<string>>;
  /** Offering keys whose price kept failing, settled on "no value". */
  gaveUp: Readable<ReadonlySet<string>>;
  /** Price the rows the list shows, in that order; replaces the previous request. */
  request: (
    rows: readonly InventoryBaseItem[],
    shownKeys: readonly string[],
    lookup: WfmItemsLookup,
  ) => void;
  /** Withdraw the queued work and stop retrying. */
  dispose: () => void;
}

interface Failure {
  /** The metric that showed the failure; a new object means the queue tried again. */
  metric: ItemMetrics;
  /** When the failure was seen, which is when its cooldown started. */
  at: number;
  retries: number;
  retrying: boolean;
}

let sessions = 0;

/**
 * Prices a list of offerings through the Inventory's queue: the rank-0 price only,
 * the rows on screen first, one batch at a time under a cap, with a retry after
 * the cooldown for transient failures and a settled "no value" after repeated ones.
 */
export function createOfferingPriceSession(deps: OfferingPriceDeps): OfferingPriceSession {
  const owner = `offerings-${(sessions += 1)}`;
  const requested = writable<ReadonlySet<string>>(new Set());
  const gaveUp = writable<ReadonlySet<string>>(new Set());
  const failures = new Map<string, Failure>();
  let plan: InventoryBaseItem[] = [];
  let lookup: WfmItemsLookup = {};
  let released = 0;
  let latest: Record<string, ItemMetrics> = {};
  let gave = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const keyOf = (row: InventoryBaseItem): string => row.uniqueName ?? row.internalName;
  const settled = (row: InventoryBaseItem): boolean =>
    latest[row.internalName]?.hasPrice === true || gave.has(keyOf(row));

  function release(): void {
    const batch = plan.slice(released, released + OFFERING_BATCH_SIZE);
    if (batch.length === 0) return;
    released += batch.length;
    deps.resume();
    deps.enqueue(batch, lookup, OFFERING_PRICE_NEEDS, owner);
  }

  // The next batch goes out once everything asked for so far has an answer.
  function advance(): void {
    if (disposed || released >= plan.length) return;
    if (plan.slice(0, released).every(settled)) {
      release();
      advance();
    }
  }

  function check(): void {
    if (disposed) return;
    const now = Date.now();
    const due: InventoryBaseItem[] = [];
    const exhausted: string[] = [];
    let nextAt = Infinity;

    for (const row of plan.slice(0, released)) {
      const key = row.internalName;
      const metric = latest[key];
      if (!metric || settled(row)) {
        failures.delete(key);
        continue;
      }
      let failure = failures.get(key);
      if (!failure) {
        failure = { metric, at: now, retries: 0, retrying: false };
        failures.set(key, failure);
      } else if (failure.metric !== metric) {
        // The queue tried again and failed again; the cooldown starts over.
        failure.metric = metric;
        failure.at = now;
        failure.retrying = false;
      }
      const dueAt = failure.at + deps.retryDelayMs;
      if (dueAt > now) {
        nextAt = Math.min(nextAt, dueAt);
      } else if (failure.retrying) {
        // A retry that never reported back counts as a failed one.
        failure.retrying = false;
        failure.at = now;
        nextAt = Math.min(nextAt, now + deps.retryDelayMs);
        continue;
      } else if (failure.retries >= deps.maxRetries) {
        exhausted.push(keyOf(row));
      } else {
        failure.retries += 1;
        failure.retrying = true;
        failure.at = now;
        due.push(row);
        nextAt = Math.min(nextAt, now + deps.retryDelayMs);
      }
    }

    if (exhausted.length > 0) {
      gave = new Set([...gave, ...exhausted]);
      gaveUp.set(gave);
    }
    if (due.length > 0) {
      deps.resume();
      deps.enqueue(due, lookup, OFFERING_PRICE_NEEDS, owner);
    }
    if (timer) clearTimeout(timer);
    timer = null;
    if (Number.isFinite(nextAt)) {
      timer = setTimeout(() => {
        timer = null;
        check();
      }, nextAt - now);
    }
    if (exhausted.length > 0) advance();
  }

  const unsubscribe = deps.metrics.subscribe((metrics) => {
    latest = metrics;
    check();
    advance();
  });

  return {
    requested: { subscribe: requested.subscribe },
    gaveUp: { subscribe: gaveUp.subscribe },
    request(rows, shownKeys, nextLookup) {
      if (disposed) return;
      deps.cancel(owner);
      plan = planOfferingRequests(rows, shownKeys);
      lookup = nextLookup;
      released = 0;
      failures.clear();
      requested.set(new Set(plan.map(keyOf)));
      advance();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      deps.cancel(owner);
      unsubscribe();
    },
  };
}
