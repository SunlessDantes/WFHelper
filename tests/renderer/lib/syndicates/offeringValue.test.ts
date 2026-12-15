import { describe, expect, it } from "vitest";
import {
  formatPerThousand,
  isOfferingLocked,
  offeringMarketItems,
  offeringValues,
  offeringKey,
  OFFERING_PRICE_NEEDS,
  OFFERING_REQUEST_LIMIT,
  planOfferingRequests,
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

describe("sortOfferingsByValue ties and the unpriced tail", () => {
  interface Ranked extends Row {
    rank: number | null;
  }
  const rankOf = (row: Ranked) => row.rank;
  const list: Ranked[] = [
    { name: "none-r3", rank: 3 },
    { name: "tie-r2", rank: 2, value: priced(50, 1000) },
    { name: "none-r0", rank: 0 },
    { name: "tie-r1", rank: 1, value: priced(50, 1000) },
    { name: "dash-r5", rank: 5, value: unpriced },
    { name: "none-free", rank: null },
    { name: "top", rank: 4, value: priced(90, 1000) },
    { name: "loading-r3", rank: 3, value: loading },
    { name: "none-r3-late", rank: 3 },
  ];

  it("orders the unpriced tail by required rank, no rank first, then incoming order", () => {
    expect(names(sortOfferingsByValue(list, "plat", valueOf, rankOf))).toEqual([
      "top",
      "tie-r1",
      "tie-r2",
      "none-free",
      "none-r0",
      "none-r3",
      "loading-r3",
      "none-r3-late",
      "dash-r5",
    ]);
  });

  it("orders equal values by required rank before incoming order", () => {
    expect(
      names(sortOfferingsByValue(list, "platPerStanding", valueOf, rankOf)).slice(0, 3),
    ).toEqual(["top", "tie-r1", "tie-r2"]);
  });

  it("falls back to the incoming order when no rank is given", () => {
    expect(names(sortOfferingsByValue(list, "plat", valueOf)).slice(3)).toEqual([
      "none-r3",
      "none-r0",
      "dash-r5",
      "none-free",
      "loading-r3",
      "none-r3-late",
    ]);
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

describe("planOfferingRequests", () => {
  const rowsOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      name: `Item ${index}`,
      internalName: `/Lotus/Types/Item${index}`,
      uniqueName: `/Lotus/Types/Item${index}`,
      inventoryGroup: "misc",
      tradable: true,
    })) as unknown as Parameters<typeof planOfferingRequests>[0];
  const keysOf = (plan: ReturnType<typeof planOfferingRequests>) =>
    plan.map((row) => row.uniqueName);

  it("puts the rows the list shows first, in the order it shows them", () => {
    const rows = rowsOf(6);
    const shown = ["/Lotus/Types/Item4", "/Lotus/Types/Item1", "/Lotus/Types/Item5"];
    expect(keysOf(planOfferingRequests(rows, shown))).toEqual(shown);
  });

  it("leaves out the rows the filters hide", () => {
    const rows = rowsOf(6);
    const plan = planOfferingRequests(rows, ["/Lotus/Types/Item2", "/Lotus/Types/Item0"]);
    expect(keysOf(plan)).toEqual(["/Lotus/Types/Item2", "/Lotus/Types/Item0"]);
  });

  it("never asks for more than the cap, keeping the first rows", () => {
    const rows = rowsOf(OFFERING_REQUEST_LIMIT + 40);
    const shown = rows.map((row) => row.uniqueName as string).reverse();
    const plan = planOfferingRequests(rows, shown);
    expect(plan).toHaveLength(OFFERING_REQUEST_LIMIT);
    expect(keysOf(plan)).toEqual(shown.slice(0, OFFERING_REQUEST_LIMIT));
    expect(planOfferingRequests(rows, shown, 5)).toHaveLength(5);
  });

  it("skips rows with no market and lists a repeated key once", () => {
    const rows = rowsOf(2);
    (rows[1] as { tradable: boolean }).tradable = false;
    const plan = planOfferingRequests(rows, [
      "/Lotus/Types/Item1",
      "/Lotus/Types/Item0",
      "/Lotus/Types/Item0",
      "/Lotus/Types/Unknown",
    ]);
    expect(keysOf(plan)).toEqual(["/Lotus/Types/Item0"]);
  });

  it("asks the queue for the rank-0 price only", () => {
    expect(OFFERING_PRICE_NEEDS).toMatchObject({
      price: true,
      network: true,
      orders: false,
      ducats: false,
      rankZeroOnly: true,
    });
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
  it("trusts the catalog for a weapon-part recipe it lists, as the Inventory does", () => {
    const AEGIS = "/Lotus/Types/Recipes/Weapons/WeaponParts/ArchSwordShieldAegis";
    const CRAFTED = "/Lotus/Types/Recipes/Weapons/WeaponParts/CraftedHiltComponent";
    const recipeDb = {
      // The item data does not flag the part tradable; warframe.market lists it.
      [AEGIS]: { name: "Centaur Aegis", category: "Misc" },
      // The item data says tradable, but the catalog has no such listing.
      [CRAFTED]: { name: "Crafted Hilt", category: "Misc", tradable: true },
    };
    const catalog = {
      centaur_aegis: {
        url_name: "centaur_aegis",
        item_name: "Centaur Aegis",
        gameRef: AEGIS,
      },
      ...wfm,
    };
    const recipes = [offering(AEGIS, 5000), offering(CRAFTED, 5000)];

    const rows = offeringMarketItems(recipes, recipeDb, catalog);
    expect(rows.find((row) => row.uniqueName === AEGIS)?.tradable).toBe(true);
    // Unlisted, so a crafted component nobody can sell: no market row at all.
    expect(rows.some((row) => row.uniqueName === CRAFTED)).toBe(false);

    const values = offeringValues(recipes, rows, {});
    expect(values.get(AEGIS)).toEqual({ plat: null, perThousand: null, loading: true });
    expect(values.has(CRAFTED)).toBe(false);
  });

  it("falls back to the item data for a recipe path while the catalog is empty", () => {
    const AEGIS = "/Lotus/Types/Recipes/Weapons/WeaponParts/ArchSwordShieldAegis";
    const rows = offeringMarketItems(
      [offering(AEGIS, 5000)],
      { [AEGIS]: { name: "Centaur Aegis", category: "Misc", tradable: true } },
      {},
    );
    expect(rows[0]?.tradable).toBe(true);
  });

  it("shows no value for a row nobody asked for, and a settled dash once it gave up", () => {
    const rows = offeringMarketItems(items, db, wfm);
    const asked = offeringValues(items, rows, {}, { requested: new Set([GALLIUM]) });
    expect(asked.get(GALLIUM)?.loading).toBe(true);
    expect(asked.has(SERRATION)).toBe(false);

    const failed = {
      [GALLIUM]: {
        platinum: null,
        ducats: null,
        slug: "gallium",
        thumb: null,
        icon: null,
        hasPrice: false,
        hasDucats: true,
        hasMeta: true,
      },
    };
    expect(offeringValues(items, rows, failed).get(GALLIUM)?.loading).toBe(true);
    const gaveUp = offeringValues(items, rows, failed, { gaveUp: new Set([GALLIUM]) });
    expect(gaveUp.get(GALLIUM)).toEqual({ plat: null, perThousand: null, loading: false });
  });
});
