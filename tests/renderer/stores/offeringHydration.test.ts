import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InventoryBaseItem } from "../../../src/lib/inventoryMarket.js";

const fetchPriceBySlugMock = vi.hoisted(() => vi.fn());
const fetchPriceByNameMock = vi.hoisted(() => vi.fn());
const fetchOrderSummaryBySlugMock = vi.hoisted(() => vi.fn());

vi.mock("../../../src/lib/wfm/wfmPrice.js", () => ({
  fetchPriceBySlug: fetchPriceBySlugMock,
  fetchPriceByName: fetchPriceByNameMock,
}));

vi.mock("../../../src/lib/wfm/orderSummaryRemote.js", () => ({
  fetchOrderSummaryBySlug: fetchOrderSummaryBySlugMock,
}));

vi.mock("../../../src/lib/wfm/wfmItemMeta.js", () => ({
  fetchWfmItemMetaBySlug: vi.fn(async () => null),
}));

function makeItem(overrides: Partial<InventoryBaseItem> = {}): InventoryBaseItem {
  return {
    name: "Test Item",
    internalName: "/Lotus/Test/Item",
    category: "Misc",
    categoryLabel: "Misc",
    rank: 0,
    maxRank: 0,
    imageUrl: null,
    isPrime: false,
    masteryReq: 0,
    vaulted: false,
    tradable: true,
    description: "",
    components: [],
    drops: [],
    wikiaUrl: null,
    inventoryGroup: "misc",
    partType: "normal",
    amount: 0,
    favorite: false,
    equipped: false,
    orderPlaced: false,
    completeSets: null,
    marketSlug: "test_item",
    marketTradable: true,
    marketThumb: null,
    subtype: null,
    ...overrides,
  };
}

function makeMod(): InventoryBaseItem {
  return makeItem({
    name: "Serration",
    internalName: "/Lotus/Upgrades/Mods/Rifle/Serration#r0m10",
    category: "Mods",
    categoryLabel: "Mods",
    maxRank: 10,
    inventoryGroup: "mods",
    marketSlug: "serration",
    marketThumb: "items/images/en/thumbs/serration.png",
  });
}

async function settle(): Promise<void> {
  const { HYDRATION_TICK_MS } = await import("../../../src/stores/hydration/hydrationTypes.js");
  await vi.advanceTimersByTimeAsync(HYDRATION_TICK_MS * 3);
}

describe("price hydration shared by the Inventory and the syndicate offerings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    fetchPriceBySlugMock.mockReset();
    fetchPriceByNameMock.mockReset();
    fetchOrderSummaryBySlugMock.mockReset();
    fetchPriceBySlugMock.mockImplementation(async (slug: string) => ({
      status: "ok",
      slug,
      median: 40,
      timestamp: Date.now(),
    }));
    fetchPriceByNameMock.mockResolvedValue(null);
    fetchOrderSummaryBySlugMock.mockResolvedValue({
      status: "ok",
      data: { wts: 30, wtb: 20, timestamp: Date.now() },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fetches a price over the network after a cache-only pass stamped the key without one", async () => {
    const { createInventoryHydrationController } =
      await import("../../../src/stores/inventoryHydration.js");
    const controller = createInventoryHydrationController();
    const item = makeItem();

    // The Inventory's background pass: no network, so hasPrice is stamped with no value.
    controller.enqueue([item], {}, { price: true, ducats: false, orders: false });
    await settle();
    expect(fetchPriceBySlugMock).not.toHaveBeenCalled();

    controller.enqueue([item], {}, { price: true, ducats: false, orders: false, network: true });
    await settle();

    expect(fetchPriceBySlugMock).toHaveBeenCalledWith("test_item", expect.anything());
    let metric: { platinum?: number | null } | undefined;
    controller.metricsByKey.subscribe((all) => (metric = all[item.internalName]))();
    expect(metric?.platinum).toBe(40);
  });

  it("does not refetch a cache-only key when the request may not use the network", async () => {
    const { createInventoryHydrationController } =
      await import("../../../src/stores/inventoryHydration.js");
    const controller = createInventoryHydrationController();
    const item = makeItem();

    controller.enqueue([item], {}, { price: true, ducats: false, orders: false });
    await settle();
    controller.enqueue([item], {}, { price: true, ducats: false, orders: false });
    await settle();

    expect(fetchPriceBySlugMock).not.toHaveBeenCalled();
  });

  it("fetches orders when a price-only request promoted cached prices and orders come next", async () => {
    const { setCachedPrice } = await import("../../../src/lib/wfm/priceCache.js");
    const { rendererPriceCacheKey } = await import("../../../config/shared/wfmCacheKeys.js");
    setCachedPrice(rendererPriceCacheKey("serration", 0), 12);
    setCachedPrice(rendererPriceCacheKey("serration", 10), 45);
    const { createInventoryHydrationController } =
      await import("../../../src/stores/inventoryHydration.js");
    const controller = createInventoryHydrationController();
    const mod = makeMod();

    // The syndicate pass asks for prices only.
    controller.enqueue([mod], {}, { price: true, ducats: false, orders: false, network: true });
    await settle();
    expect(fetchOrderSummaryBySlugMock).not.toHaveBeenCalled();
    // The cached prices were promoted as they are, with no fetch, and vouch for no orders.
    expect(fetchPriceBySlugMock).not.toHaveBeenCalled();
    let promoted: { platinumR0?: number | null; hasOrdersR0?: boolean } | undefined;
    controller.metricsByKey.subscribe((all) => (promoted = all[mod.internalName]))();
    expect(promoted?.platinumR0).toBe(12);
    expect(promoted?.hasOrdersR0).toBe(false);

    // The Inventory opens the mod and wants its orders.
    controller.enqueue([mod], {}, { price: true, ducats: false, orders: true, network: true });
    await settle();

    expect(fetchOrderSummaryBySlugMock).toHaveBeenCalledWith("serration", { rank: 0 });
    expect(fetchOrderSummaryBySlugMock).toHaveBeenCalledWith("serration", { rank: 10 });
  });

  it("asks only for the rank-0 price of a ranked item when the request says so", async () => {
    const { createInventoryHydrationController } =
      await import("../../../src/stores/inventoryHydration.js");
    const controller = createInventoryHydrationController();
    const mod = makeMod();

    controller.enqueue(
      [mod],
      {},
      { price: true, ducats: false, orders: false, network: true, rankZeroOnly: true },
    );
    await settle();
    const ranks = fetchPriceBySlugMock.mock.calls.map(([, options]) => options?.rank);
    expect(ranks).toContain(0);
    expect(ranks).not.toContain(10);

    // That is a complete answer for the same kind of request, so nothing is fetched again.
    fetchPriceBySlugMock.mockClear();
    controller.enqueue(
      [mod],
      {},
      { price: true, ducats: false, orders: false, network: true, rankZeroOnly: true },
    );
    await settle();
    expect(fetchPriceBySlugMock).not.toHaveBeenCalled();

    // The Inventory still gets the max-rank price when it asks for the pair.
    controller.enqueue([mod], {}, { price: true, ducats: false, orders: false, network: true });
    await settle();
    expect(fetchPriceBySlugMock.mock.calls.map(([, options]) => options?.rank)).toContain(10);
  });

  it("withdraws the queued work of one owner and leaves the rest", async () => {
    const { createInventoryHydrationController } =
      await import("../../../src/stores/inventoryHydration.js");
    const { HYDRATION_BATCH_SIZE } =
      await import("../../../src/stores/hydration/hydrationTypes.js");
    const controller = createInventoryHydrationController();
    const needs = { price: true, ducats: false, orders: false, network: true };
    const make = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) =>
        makeItem({
          internalName: `/Lotus/${prefix}/${index}`,
          marketSlug: `${prefix}_${index}`.toLowerCase(),
        }),
      );

    // The first batch starts at once; the rest wait in the queue.
    controller.enqueue(make("Inventory", HYDRATION_BATCH_SIZE), {}, needs);
    controller.enqueue(make("Offering", 5), {}, needs, "offerings");
    controller.enqueue(make("Late", 3), {}, needs);
    controller.cancel("offerings");
    await vi.advanceTimersByTimeAsync(2_000);

    const slugs = fetchPriceBySlugMock.mock.calls.map(([slug]) => slug as string);
    expect(slugs.filter((slug) => slug.startsWith("offering_"))).toEqual([]);
    expect(slugs.filter((slug) => slug.startsWith("late_"))).toHaveLength(3);
    expect(slugs.filter((slug) => slug.startsWith("inventory_"))).toHaveLength(
      HYDRATION_BATCH_SIZE,
    );
  });
});
