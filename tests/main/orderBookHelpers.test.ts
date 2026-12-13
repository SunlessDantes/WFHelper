import { describe, expect, it } from "vitest";

import {
  clampSellOrderQuantity,
  filterOrderBookByStatus,
  lowestIngameSellPrice,
  resolveOrderBookMaxRank,
  resolveOrderBookRequestRank,
} from "../../config/shared/orderBookHelpers";

describe("orderBookHelpers", () => {
  it("returns the lowest per-unit ingame sell price and ignores online/offline listings", () => {
    expect(
      lowestIngameSellPrice([
        { platinum: 12, status: "offline" },
        { platinum: 18, status: "online" },
        { platinum: 25, status: "ingame" },
        { platinum: 21, status: "ingame" },
        { platinum: 60, unitPlatinum: 15, status: "ingame" }, // 15p/unit
      ]),
    ).toBe(15);

    expect(
      lowestIngameSellPrice([
        { platinum: 10, status: "online" },
        { platinum: 5, status: "offline" },
      ]),
    ).toBeNull();
    expect(lowestIngameSellPrice([])).toBeNull();
  });

  it("keeps only ingame listings when inGameOnly is active, hiding online and offline entries", () => {
    const entries = [
      { id: "a", status: "ingame" },
      { id: "b", status: "online" },
      { id: "c", status: "offline" },
      { id: "d", status: "invisible" },
      { id: "e", status: null },
      { id: "f", status: "ingame" },
    ];

    expect(filterOrderBookByStatus(entries, true).map((e) => e.id)).toEqual(["a", "f"]);
    expect(filterOrderBookByStatus(entries, false).map((e) => e.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
  });

  it("clamps sell order quantity to [1, 999] and rejects invalid amounts", () => {
    expect(clampSellOrderQuantity(5)).toBe(5);
    expect(clampSellOrderQuantity(3.9)).toBe(3);
    expect(clampSellOrderQuantity(1500)).toBe(999);
    expect(clampSellOrderQuantity(0)).toBeNull();
    expect(clampSellOrderQuantity(-2)).toBeNull();
    expect(clampSellOrderQuantity(null)).toBeNull();
    expect(clampSellOrderQuantity(undefined)).toBeNull();
  });

  it("resolves orderbook max rank from item metadata, book entries, or group default", () => {
    expect(resolveOrderBookMaxRank(10, "mods", [])).toBe(10);
    expect(resolveOrderBookMaxRank(null, "mods", [{ rank: 0 }, { rank: 5 }, { rank: 3 }])).toBe(5);
    expect(resolveOrderBookMaxRank(null, "arcanes", [])).toBe(5);
  });

  it("resolves optional rank filter with maxed toggle", () => {
    expect(
      resolveOrderBookRequestRank({
        isRanked: false,
        selectedRank: "3",
        maxedOnly: true,
        maxRank: 5,
      }),
    ).toBeNull();

    expect(
      resolveOrderBookRequestRank({
        isRanked: true,
        selectedRank: "",
        maxedOnly: false,
        maxRank: 10,
      }),
    ).toBeNull();

    expect(
      resolveOrderBookRequestRank({
        isRanked: true,
        selectedRank: "",
        maxedOnly: true,
        maxRank: 10,
      }),
    ).toBe(10);

    expect(
      resolveOrderBookRequestRank({
        isRanked: true,
        selectedRank: "3",
        maxedOnly: false,
        maxRank: 5,
      }),
    ).toBe(3);

    expect(
      resolveOrderBookRequestRank({
        isRanked: true,
        selectedRank: "12",
        maxedOnly: false,
        maxRank: 5,
      }),
    ).toBe(5);
  });
});
