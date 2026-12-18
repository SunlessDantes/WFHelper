import { describe, expect, it } from "vitest";

import { buildRepriceRows, priceRepriceRow } from "../../../src/lib/market/repriceOrders";
import {
  suggestPrice,
  type DampingRule,
  type PricingListing,
} from "../../../src/lib/tradeWorkbench/pricingStrategies";
import type { WfmOrder } from "../../../src/types/market";

const NO_DAMPING: DampingRule = {
  minListingsBelow: 0,
  maxDropPercent: 100,
  maxDropPlat: 99_999,
  outlierPercent: 0,
};

function listing(
  platinum: number,
  status: string,
  userName = "Seller",
  rank?: number | null,
): PricingListing {
  return {
    platinum,
    quantity: 1,
    status,
    userName,
    ...(rank !== undefined ? { rank } : {}),
  };
}

describe("match-cheapest ingame reprice", () => {
  it("matches only ingame sellers and considers all ranks for match-cheapest", () => {
    const book = [
      listing(10, "online", "OnlineOnly", 0),
      listing(12, "offline", "OfflineUser", 0),
      listing(18, "ingame", "IngameR5", 5),
      listing(25, "ingame", "IngameR0", 0),
    ];

    const suggestion = suggestPrice(
      { id: "match-cheapest" },
      { sellListings: book, currentPrice: 30, targetRank: 0 },
      NO_DAMPING,
    );
    expect(suggestion.price).toBe(18);
  });

  it("keeps rank filtering and online+ingame sellers for non-match-cheapest strategies", () => {
    const book = [
      listing(14, "online", "OnlineR0", 0),
      listing(11, "ingame", "IngameR5", 5),
      listing(20, "ingame", "IngameR0", 0),
    ];

    const suggestion = suggestPrice(
      { id: "cheapest-minus-one" },
      { sellListings: book, currentPrice: 30, targetRank: 0 },
      NO_DAMPING,
    );
    expect(suggestion.price).toBe(13);
  });

  it("prices a reprice row using targetRank for cheapest-minus-one and ingame-only for match-cheapest", () => {
    const order: WfmOrder = {
      id: "ord-1",
      itemId: "item-1",
      itemName: "Serration",
      itemUrlName: "serration",
      itemThumb: null,
      orderType: "sell",
      platinum: 50,
      quantity: 1,
      perTrade: 1,
      visible: true,
      modRank: 0,
      subtype: null,
    };
    const [row] = buildRepriceRows([order]);
    const withBook = {
      ...row,
      sellBook: [
        listing(15, "online", "OnlineLow", 0),
        listing(22, "ingame", "IngameLow", 5),
        listing(35, "ingame", "IngameSameRank", 0),
      ],
    };

    const matched = priceRepriceRow(withBook, { id: "match-cheapest" }, "Me", NO_DAMPING);
    expect(matched.nextPrice).toBe(22);

    const undercut = priceRepriceRow(withBook, { id: "cheapest-minus-one" }, "Me", NO_DAMPING);
    expect(undercut.nextPrice).toBe(14);
  });
});
