import { describe, expect, it } from "vitest";
import {
  formatPerThousand,
  isOfferingLocked,
  offeringMarketItems,
  offeringValues,
  offeringKey,
  platPerThousandStanding,
  sortOfferingsByValue,
  type OfferingValue,
} from "../../../../src/lib/syndicates/offeringValue.js";

interface Row {
  name: string;
  value?: OfferingValue;
}

const priced = (plat: number, standing: number): OfferingValue => ({
  plat,
  perThousand: platPerThousandStanding(plat, standing) ?? null,
  loading: false,
});
const unpriced: OfferingValue = { plat: null, perThousand: null, loading: false };
const loading: OfferingValue = { plat: null, perThousand: null, loading: true };

const rows: Row[] = [
  { name: "cheap", value: priced(10, 1000) },
  { name: "none" },
  { name: "dear", value: priced(100, 50000) },
  { name: "loading", value: loading },
  { name: "dense", value: priced(40, 2000) },
  { name: "free", value: priced(60, 0) },
  { name: "dash", value: unpriced },
];
const names = (list: Row[]) => list.map((row) => row.name);
const valueOf = (row: Row) => row.value;

describe("platPerThousandStanding", () => {
  it("scales platinum to a thousand standing", () => {
    expect(platPerThousandStanding(25, 2000)).toBe(12.5);
    expect(platPerThousandStanding(100, 50000)).toBe(2);
  });

  it("is undefined, not Infinity, without a standing cost", () => {
    expect(platPerThousandStanding(60, 0)).toBeUndefined();
    expect(platPerThousandStanding(60, null)).toBeUndefined();
    expect(platPerThousandStanding(60, -5)).toBeUndefined();
  });

  it("is undefined without a price", () => {
    expect(platPerThousandStanding(null, 1000)).toBeUndefined();
    expect(platPerThousandStanding(undefined, 1000)).toBeUndefined();
    expect(platPerThousandStanding(Number.NaN, 1000)).toBeUndefined();
  });
});

describe("sortOfferingsByValue", () => {
  it("leaves the incoming order for the rank sort", () => {
    const sorted = sortOfferingsByValue(rows, "rank", valueOf);
    expect(names(sorted)).toEqual(names(rows));
    expect(sorted).not.toBe(rows);
  });

  it("orders by platinum, high to low, with unpriced items last in their own order", () => {
    expect(names(sortOfferingsByValue(rows, "plat", valueOf))).toEqual([
      "dear",
      "free",
      "dense",
      "cheap",
      "none",
      "loading",
      "dash",
    ]);
  });

  it("orders by platinum per standing, with a zero cost counted as unpriced", () => {
    expect(names(sortOfferingsByValue(rows, "platPerStanding", valueOf))).toEqual([
      "dense",
      "cheap",
      "dear",
      "none",
      "loading",
      "free",
      "dash",
    ]);
  });

  it("keeps the incoming order between equal values", () => {
    const ties: Row[] = [
      { name: "a", value: priced(50, 1000) },
      { name: "b", value: priced(50, 1000) },
      { name: "c", value: priced(80, 1000) },
      { name: "d", value: priced(50, 1000) },
    ];
    expect(names(sortOfferingsByValue(ties, "plat", valueOf))).toEqual(["c", "a", "b", "d"]);
    expect(names(sortOfferingsByValue(ties, "platPerStanding", valueOf))).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("does not change its input", () => {
    const before = names(rows);
    sortOfferingsByValue(rows, "plat", valueOf);
    expect(names(rows)).toEqual(before);
  });

  it("sorts a price of zero ahead of the unpriced", () => {
    const list: Row[] = [{ name: "none" }, { name: "zero", value: priced(0, 100) }];
    expect(names(sortOfferingsByValue(list, "plat", valueOf))).toEqual(["zero", "none"]);
  });
});

describe("offeringKey", () => {
  it("drops the store wrapper", () => {
    expect(offeringKey({ itemType: "", storeItem: "/Lotus/StoreItems/Types/Thing" })).toBe(
      "/Lotus/Types/Thing",
    );
    expect(offeringKey({ itemType: "/Lotus/Types/Other", storeItem: "/Lotus/StoreItems/X" })).toBe(
      "/Lotus/Types/Other",
    );
  });
});

describe("formatPerThousand", () => {
  it("shows one decimal", () => {
    expect(formatPerThousand(12.5, "en")).toBe("12.5");
    expect(formatPerThousand(2, "en")).toBe("2.0");
    expect(formatPerThousand(1234.56, "en")).toBe("1,234.6");
  });
});

describe("isOfferingLocked", () => {
  it("locks ranks above the player's", () => {
    expect(isOfferingLocked(3, true, 2)).toBe(true);
    expect(isOfferingLocked(2, true, 2)).toBe(false);
    expect(isOfferingLocked(0, true, 2)).toBe(false);
  });

  it("never locks an unrestricted item, an unknown rank or a syndicate without a ladder", () => {
    expect(isOfferingLocked(null, true, 2)).toBe(false);
    expect(isOfferingLocked(3, true, null)).toBe(false);
    expect(isOfferingLocked(3, false, 0)).toBe(false);
  });
});

describe("offering market values", () => {
  const SERRATION = "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod";
  const GALLIUM = "/Lotus/Types/Items/MiscItems/Gallium";
  const SIGIL = "/Lotus/Upgrades/Skins/Sigils/ExampleSigil";
  const MISSING = "/Lotus/Types/Unknown/Mystery";
  const db = {
    [SERRATION]: { name: "Serration", category: "Mods", tradable: true },
    [GALLIUM]: { name: "Gallium", category: "Resources", tradable: true },
    [SIGIL]: { name: "Example Sigil", category: "Skins", tradable: false },
  };
  const wfm = {
    serration: {
      url_name: "serration",
      item_name: "Serration",
      gameRef: SERRATION,
      maxRank: 10,
    },
    gallium: { url_name: "gallium", item_name: "Gallium", gameRef: GALLIUM },
  };
  const offering = (itemType: string, standingCost: number, quantity?: number) => ({
    itemType,
    storeItem: itemType.replace("/Lotus/", "/Lotus/StoreItems/"),
    name: itemType,
    iconUrl: null,
    iconFallbackUrl: null,
    category: "other" as const,
    standingCost,
    creditsCost: 0,
    requiredRank: null,
    ...(quantity ? { quantity } : {}),
  });
  const items = [
    offering(SERRATION, 25000),
    offering(GALLIUM, 0, 3),
    offering(SIGIL, 1000),
    offering(MISSING, 1000),
  ];

  it("builds rows for known items, reusing the inventory's rank-split metric key", () => {
    const rows = offeringMarketItems(items, db, wfm);
    expect(rows.map((row) => row.internalName).sort()).toEqual(
      [GALLIUM, `${SERRATION}#r0m10`, SIGIL].sort(),
    );
    const mod = rows.find((row) => row.uniqueName === SERRATION);
    expect(mod?.inventoryGroup).toBe("mods");
    expect(mod?.marketSlug).toBe("serration");
  });

  it("prices tradable items from the shared metrics and leaves the rest without a value", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const values = offeringValues(items, rows, {
      [`${SERRATION}#r0m10`]: {
        platinum: 40,
        ducats: null,
        slug: "serration",
        thumb: null,
        icon: null,
        hasPrice: true,
        hasDucats: true,
        hasMeta: true,
      },
    });
    expect(values.get(SERRATION)).toEqual({ plat: 40, perThousand: 1.6, loading: false });
    // Still on its way: no metric yet.
    expect(values.get(GALLIUM)).toEqual({ plat: null, perThousand: null, loading: true });
    // Untradable and unknown items have no market at all.
    expect(values.has(SIGIL)).toBe(false);
    expect(values.has(MISSING)).toBe(false);
  });

  it("values a stack by its quantity and counts a settled price with no data as not loading", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const values = offeringValues(items, rows, {
      [GALLIUM]: {
        platinum: 5,
        ducats: null,
        slug: "gallium",
        thumb: null,
        icon: null,
        hasPrice: true,
        hasDucats: true,
        hasMeta: true,
      },
      [`${SERRATION}#r0m10`]: {
        platinum: null,
        ducats: null,
        slug: "serration",
        thumb: null,
        icon: null,
        hasPrice: true,
        hasDucats: true,
        hasMeta: true,
      },
    });
    // A zero standing cost has no ratio.
    expect(values.get(GALLIUM)).toEqual({ plat: 15, perThousand: null, loading: false });
    expect(values.get(SERRATION)).toEqual({ plat: null, perThousand: null, loading: false });
  });
});
