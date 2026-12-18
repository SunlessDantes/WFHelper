import { describe, expect, it } from "vitest";

import {
  craftableProductNames,
  foundryClaimableProducts,
  isCraftableProduct,
  isFoundryBuildClaimable,
} from "../../../../src/lib/inventory/foundryResources.js";
import type {
  FoundryBuildingItem,
  FoundryData,
  FoundryRecipeItem,
  ItemDbEntry,
} from "../../../../src/types/inventory.js";

const NOW = Date.UTC(2026, 0, 2, 12, 0, 0);

function building(overrides: Partial<FoundryBuildingItem>): FoundryBuildingItem {
  return {
    name: "Build",
    imageUrl: null,
    endDate: null,
    uniqueName: null,
    productUniqueName: null,
    category: "Misc",
    ingredients: [],
    buildPrice: 0,
    ...overrides,
  };
}

function foundry(builds: FoundryBuildingItem[]): FoundryData {
  return { building: builds, recipes: [] };
}

describe("isFoundryBuildClaimable", () => {
  it("claims a build whose end date has passed and not one still running", () => {
    expect(isFoundryBuildClaimable({ endDate: new Date(NOW - 1) }, NOW)).toBe(true);
    expect(isFoundryBuildClaimable({ endDate: new Date(NOW + 1) }, NOW)).toBe(false);
  });

  it("claims a build whose end date is exactly now", () => {
    expect(isFoundryBuildClaimable({ endDate: new Date(NOW) }, NOW)).toBe(true);
  });

  it("leaves a build without an end date running", () => {
    expect(isFoundryBuildClaimable({ endDate: null }, NOW)).toBe(false);
  });
});

describe("foundryClaimableProducts", () => {
  it("collects the finished products and skips the ones still building", () => {
    const products = foundryClaimableProducts(
      foundry([
        building({
          endDate: new Date(NOW - 60_000),
          uniqueName: "/Recipes/LexPrimeBlueprint",
          productUniqueName: "/W/LexPrime",
        }),
        building({
          endDate: new Date(NOW + 60_000),
          uniqueName: "/Recipes/SomaPrimeBlueprint",
          productUniqueName: "/W/SomaPrime",
        }),
      ]),
      NOW,
    );

    expect([...products]).toEqual(["/W/LexPrime"]);
  });

  it("falls back to the blueprint when the recipe did not resolve a product", () => {
    const products = foundryClaimableProducts(
      foundry([
        building({
          endDate: new Date(NOW - 1),
          uniqueName: "/Recipes/UnmappedThingBlueprint",
          productUniqueName: null,
        }),
      ]),
      NOW,
    );

    expect([...products]).toEqual(["/Recipes/UnmappedThingBlueprint"]);
  });

  it("skips a finished build that names nothing at all", () => {
    expect(
      foundryClaimableProducts(foundry([building({ endDate: new Date(NOW - 1) })]), NOW).size,
    ).toBe(0);
  });
});

describe("craftableProductNames", () => {
  const ORE = "/Lotus/Types/Items/MiscItems/Ferrite";
  const ALLOY = "/Lotus/Types/Items/Gems/Eidolon/UncommonOreAAlloyAItem";
  const ALLOY_BP = "/Lotus/Types/Recipes/Components/FersteelAlloyBlueprint";
  const db: Record<string, ItemDbEntry> = {
    [ALLOY]: {
      name: "Fersteel Alloy",
      recipe: { buildPrice: 0, buildTime: 0, num: 20, ingredients: [] },
    },
    [ALLOY_BP]: { name: "Fersteel Alloy Blueprint", reusableBlueprint: true },
  };
  const recipe = (overrides: Partial<FoundryRecipeItem> = {}): FoundryRecipeItem => ({
    name: "Fersteel Alloy",
    imageUrl: null,
    count: 1,
    uniqueName: ALLOY_BP,
    productUniqueName: ALLOY,
    isIngredient: true,
    category: "Misc",
    ingredients: [{ uniqueName: ORE, count: 800 }],
    buildPrice: 0,
    buildTime: 0,
    ...overrides,
  });

  it("names the product of a held blueprint whose ore is in hand", () => {
    const products = craftableProductNames([recipe()], new Map([[ORE, 1000]]), db);
    expect([...products]).toEqual([ALLOY]);
  });

  it("leaves the product out when the ore falls short", () => {
    expect(craftableProductNames([recipe()], new Map([[ORE, 100]]), db).size).toBe(0);
  });

  it("leaves out a recipe that names no product", () => {
    const products = craftableProductNames(
      [recipe({ productUniqueName: null })],
      new Map([[ORE, 1000]]),
      db,
    );
    expect(products.size).toBe(0);
  });

  it("matches a set's Component spelling to the Blueprint spelling", () => {
    const names = new Set([ALLOY_BP]);
    expect(isCraftableProduct(ALLOY_BP.replace(/Blueprint$/, "Component"), names)).toBe(true);
    expect(isCraftableProduct("/Lotus/Other", names)).toBe(false);
  });
});
