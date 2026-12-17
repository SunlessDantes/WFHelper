import { describe, expect, it } from "vitest";
import { isUnownedRow } from "../../../../src/lib/inventory/modCollection.js";
import { createMissingEquipmentSelector } from "../../../../src/lib/inventory/unownedItems.js";
import { computeInventoryValueTotals } from "../../../../src/lib/inventory/valueTotals.js";
import {
  buildBaseInventoryItems,
  buildInventoryViewItems,
  shouldHydrateMetrics,
} from "../../../../src/lib/inventoryMarket.js";
import { buildParsedItemFromDb } from "../../../../src/lib/parsedItemFromDb.js";
import type { ParsedItem } from "../../../../src/types/inventory.js";

const options = {
  tab: "equipment",
  enabled: true,
  inventoryLoaded: true,
  hideFounder: false,
} as const;

function gear(name: string, overrides: Partial<ParsedItem> = {}): ParsedItem {
  return {
    ...buildParsedItemFromDb("/Lotus/" + name, { name, category: "Warframes" }, new Map()),
    currentlyOwned: false,
    maxRank: 30,
    ...overrides,
  };
}

describe("missing equipment", () => {
  it("waits for inventory and only adds rows on Equipment when enabled", () => {
    const select = createMissingEquipmentSelector();
    const items = [gear("Ash")];
    expect(select(items, [], { ...options, enabled: false })).toEqual([]);
    expect(select(items, [], { ...options, inventoryLoaded: false })).toEqual([]);
    expect(select(undefined, [], options)).toEqual([]);
    for (const tab of ["everything", "pets", "mods", "arcanes"] as const) {
      expect(select(items, [], { ...options, tab })).toEqual([]);
    }
  });

  it("excludes owned identities, English and localized names, and unknown ownership", () => {
    const items = [
      gear("Ash", { currentlyOwned: true }),
      buildParsedItemFromDb("/Lotus/Loki", { name: "Loki" }, new Map()),
      gear("Volt"),
      gear("Rhino"),
      gear("Nyx", { displayName: "Localized" }),
      gear("Mag"),
    ];
    const owned = [
      gear("Renamed", { internalName: "/Lotus/Volt" }),
      gear("RHINO"),
      gear("Alias", { displayName: "localized" }),
      gear("Mag", { amount: 0, inventoryGroup: "incomplete_sets" }),
    ];
    expect(createMissingEquipmentSelector()(items, owned, options).map((row) => row.name)).toEqual([
      "Mag",
    ]);
  });

  it("omits modular parts while keeping regular companions and hound weapons", () => {
    const paths = [
      "SUModularSecondarySet1/Barrel/Part",
      "InfKitGun/Handles/Part",
      "SUModularPrimarySet1/Clip/Part",
      "ModularMelee01/Tip/Strike",
      "ModularMelee01/Handle/Grip",
      "ModularMelee01/Link/Link",
      "OperatorAmplifiers/Set1/Barrel/Prism",
      "OperatorAmplifiers/Set1/Chassis/Scaffold",
      "OperatorAmplifiers/Set1/Grip/Brace",
      "Pets/MoaPets/MoaPetParts/MoaPetHeadLambeo",
      "Pets/ZanukaPets/ZanukaPetParts/ZanukaPetPartHeadA",
      "Hoverboard/HoverboardParts/BoardDeck",
    ];
    const items = [
      ...paths.map((path) => gear(path)),
      gear("Kubrow", { category: "Companions" }),
      gear("Akaten", {
        category: "Companions",
        uniqueName: "/Lotus/Pets/ZanukaPets/ZanukaPetMeleeWeaponPS",
      }),
    ];
    const rows = createMissingEquipmentSelector()(items, [], options);
    expect(rows.map((row) => row.name)).toEqual(["Kubrow", "Akaten"]);
    expect(rows[0]).toMatchObject({
      inventoryGroup: "equipment",
      category: "companions",
      categoryLabel: "Companion",
    });
  });

  it("caches by catalog, inventory and Founder preference", () => {
    const select = createMissingEquipmentSelector();
    const items = ["Excalibur Prime", "Skana Prime", "Lato Prime", "Ash"].map((name) => gear(name));
    const owned: ParsedItem[] = [];
    const rows = select(items, owned, options);
    expect(rows).toHaveLength(4);
    expect(select(items, owned, { ...options })).toBe(rows);
    const refreshed = [...items];
    expect(select(refreshed, owned, options)).not.toBe(rows);
    const hidden = { ...options, hideFounder: true };
    expect(select(refreshed, owned, hidden).map((row) => row.name)).toEqual(["Ash"]);
    expect(select(refreshed, [gear("Ash")], hidden)).toEqual([]);
  });

  it("prices sold gear without carrying its rank or counting it in totals", () => {
    const sold = gear("Ash Prime", {
      status: "mastered",
      rank: 30,
      isPrime: true,
      vaulted: true,
      tradable: true,
      imageUrl: "ash.png",
    });
    const rows = createMissingEquipmentSelector()([sold], [], options);
    const base = buildBaseInventoryItems(rows, "equipment", {}, {}, {});
    expect(base[0]).toMatchObject({
      internalName: "/Lotus/Ash Prime#missing",
      category: "warframes",
      categoryLabel: "Warframe",
      amount: 0,
      rank: 0,
      maxRank: 30,
      favorite: false,
      equipped: false,
      isPrime: true,
      vaulted: true,
      tradable: true,
      imageUrl: "ash.png",
    });
    expect(isUnownedRow(base[0])).toBe(true);
    expect(shouldHydrateMetrics(base[0])).toBe(true);
    const view = buildInventoryViewItems(base, {
      [base[0].internalName]: {
        platinum: 40,
        ducats: null,
        slug: "ash_prime",
        thumb: null,
        icon: null,
        hasPrice: true,
        hasDucats: false,
        hasMeta: false,
      },
    });
    expect(view[0].platinum).toBe(40);
    expect(view[0].marketSlug).toBeTruthy();
    expect(computeInventoryValueTotals(view, "tradable")).toMatchObject({
      counted: 0,
      platinum: 0,
      unpriced: 0,
    });
  });
});
