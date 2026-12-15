import { get, writable } from "svelte/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InventoryBaseItem, ItemMetrics } from "../../../../src/lib/inventoryMarket.js";
import {
  createOfferingPriceSession,
  type OfferingPriceDeps,
} from "../../../../src/lib/syndicates/offeringPriceSession.js";
import {
  OFFERING_BATCH_SIZE,
  OFFERING_PRICE_NEEDS,
  OFFERING_REQUEST_LIMIT,
} from "../../../../src/lib/syndicates/offeringValue.js";

const RETRY_MS = 21_000;

const row = (index: number): InventoryBaseItem =>
  ({
    name: `Item ${index}`,
    internalName: `/Lotus/Types/Item${index}`,
    uniqueName: `/Lotus/Types/Item${index}`,
    inventoryGroup: "misc",
    tradable: true,
  }) as unknown as InventoryBaseItem;

const metric = (hasPrice: boolean, platinum: number | null = null): ItemMetrics => ({
  platinum,
  ducats: null,
  slug: "slug",
  thumb: null,
  icon: null,
  hasPrice,
  hasDucats: true,
  hasMeta: true,
});

function setup(maxRetries = 2) {
  const metrics = writable<Record<string, ItemMetrics>>({});
  const enqueue = vi.fn<OfferingPriceDeps["enqueue"]>();
  const cancel = vi.fn();
  const resume = vi.fn();
  const session = createOfferingPriceSession({
    metrics,
    enqueue,
    cancel,
    resume,
    retryDelayMs: RETRY_MS,
    maxRetries,
  });
  const patch = (index: number, value: ItemMetrics) =>
    metrics.update((all) => ({ ...all, [`/Lotus/Types/Item${index}`]: value }));
  const keys = (call: number) => enqueue.mock.calls[call]![0].map((item) => item.uniqueName);
  return { session, metrics, enqueue, cancel, resume, patch, keys };
}

describe("createOfferingPriceSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for the rank-0 price of the rows on the list, shown rows first", () => {
    const { session, enqueue, resume, keys } = setup();
    const rows = [0, 1, 2, 3].map(row);
    session.request(rows, ["/Lotus/Types/Item3", "/Lotus/Types/Item1"], {});
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(keys(0)).toEqual(["/Lotus/Types/Item3", "/Lotus/Types/Item1"]);
    expect(enqueue.mock.calls[0]![2]).toBe(OFFERING_PRICE_NEEDS);
    expect(enqueue.mock.calls[0]![2].rankZeroOnly).toBe(true);
    expect(resume).toHaveBeenCalled();
    expect([...get(session.requested)]).toEqual(["/Lotus/Types/Item3", "/Lotus/Types/Item1"]);
  });

  it("sends one batch at a time and the next once the last has answers, under the cap", () => {
    const { session, enqueue, patch, keys } = setup();
    const total = OFFERING_REQUEST_LIMIT + 30;
    const rows = Array.from({ length: total }, (_, index) => row(index));
    session.request(
      rows,
      rows.map((item) => item.uniqueName as string),
      {},
    );
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(keys(0)).toHaveLength(OFFERING_BATCH_SIZE);

    for (let index = 0; index < OFFERING_BATCH_SIZE - 1; index += 1) patch(index, metric(true, 5));
    expect(enqueue).toHaveBeenCalledTimes(1);
    patch(OFFERING_BATCH_SIZE - 1, metric(true, 5));
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(keys(1)[0]).toBe(`/Lotus/Types/Item${OFFERING_BATCH_SIZE}`);

    // Answer everything it is given; the cap holds however long that goes on.
    for (let index = 0; index < total; index += 1) patch(index, metric(true, 5));
    const asked = new Set(enqueue.mock.calls.flatMap(([items]) => items.map((i) => i.uniqueName)));
    expect(asked.size).toBe(OFFERING_REQUEST_LIMIT);
    expect(get(session.requested).size).toBe(OFFERING_REQUEST_LIMIT);
  });

  it("withdraws its queued work before a new request and on dispose", () => {
    const { session, cancel } = setup();
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    expect(cancel).toHaveBeenCalledTimes(1);
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    expect(cancel).toHaveBeenCalledTimes(2);
    session.dispose();
    expect(cancel).toHaveBeenCalledTimes(3);
    expect(cancel.mock.calls[2]![0]).toBe(cancel.mock.calls[0]![0]);
  });

  it("asks again once a transient failure's cooldown is over, and stops when it works", () => {
    const { session, enqueue, patch, keys } = setup();
    session.request([row(0), row(1)], ["/Lotus/Types/Item0", "/Lotus/Types/Item1"], {});
    patch(0, metric(true, 30));
    patch(1, metric(false));

    vi.advanceTimersByTime(RETRY_MS - 1);
    expect(enqueue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(keys(1)).toEqual(["/Lotus/Types/Item1"]);
    expect(enqueue.mock.calls[1]![2]).toBe(OFFERING_PRICE_NEEDS);

    patch(1, metric(true, 12));
    vi.advanceTimersByTime(RETRY_MS * 5);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(get(session.gaveUp).size).toBe(0);
  });

  it("settles on no value after repeated failures instead of loading forever", () => {
    const { session, enqueue, patch } = setup(2);
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    patch(0, metric(false));

    // Each retry fails again and starts a new cooldown.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      vi.advanceTimersByTime(RETRY_MS);
      expect(enqueue).toHaveBeenCalledTimes(1 + attempt);
      expect(get(session.gaveUp).size).toBe(0);
      patch(0, metric(false));
    }
    vi.advanceTimersByTime(RETRY_MS);
    expect(enqueue).toHaveBeenCalledTimes(3);
    expect([...get(session.gaveUp)]).toEqual(["/Lotus/Types/Item0"]);

    vi.advanceTimersByTime(RETRY_MS * 10);
    expect(enqueue).toHaveBeenCalledTimes(3);
  });

  it("counts a retry that never reported back as a failed one", () => {
    const { session, enqueue, patch } = setup(1);
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    patch(0, metric(false));
    vi.advanceTimersByTime(RETRY_MS);
    expect(enqueue).toHaveBeenCalledTimes(2);
    // No new metric arrives for the retry.
    vi.advanceTimersByTime(RETRY_MS * 2);
    expect([...get(session.gaveUp)]).toEqual(["/Lotus/Types/Item0"]);
  });

  it("lets the next batch go once a row has given up", () => {
    const { session, enqueue, patch } = setup(0);
    const rows = Array.from({ length: OFFERING_BATCH_SIZE + 1 }, (_, index) => row(index));
    session.request(
      rows,
      rows.map((item) => item.uniqueName as string),
      {},
    );
    for (let index = 1; index < OFFERING_BATCH_SIZE; index += 1) patch(index, metric(true, 3));
    patch(0, metric(false));
    expect(enqueue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RETRY_MS);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls[1]![0].map((item) => item.uniqueName)).toEqual([
      `/Lotus/Types/Item${OFFERING_BATCH_SIZE}`,
    ]);
  });

  it("stops retrying and ignores later requests after dispose", () => {
    const { session, enqueue, patch } = setup();
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    patch(0, metric(false));
    session.dispose();
    vi.advanceTimersByTime(RETRY_MS * 5);
    expect(enqueue).toHaveBeenCalledTimes(1);
    session.request([row(0)], ["/Lotus/Types/Item0"], {});
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});
