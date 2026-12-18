import { describe, expect, it } from "vitest";

import {
  canCraftShortfall,
  foundryClaimableProducts,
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

describe("canCraftShortfall", () => {
  const GEM = "/Lotus/Types/Items/MiscItems/Gems/RawGem";
  const NOCTRUL = "/Lotus/Types/Items/Gems/HeartNoctrulItem";
  const NOCTRUL_BP = "/Lotus/Types/Recipes/Components/HeartNoctrulBlueprint";
  const PLATE = "/Lotus/Types/Items/MiscItems/AlloyPlate";
  const NEURODE = "/Lotus/Types/Items/MiscItems/NeurodeItem";
  const CELL = "/Lotus/Types/Items/MiscItems/OrokinCellItem";
  const NEURODE_BP = "/Lotus/Types/Recipes/Components/NeurodeBlueprint";
  const CELL_BP = "/Lotus/Types/Recipes/Components/OrokinCellBlueprint";
  const db: Record<string, ItemDbEntry> = {
    [NOCTRUL]: {
      name: "Heart Noctrul",
      recipe: { buildPrice: 0, buildTime: 0, num: 10, ingredients: [] },
    },
    [NOCTRUL_BP]: { name: "Heart Noctrul Blueprint", reusableBlueprint: true },
    [NEURODE_BP]: { name: "Neurode Blueprint", reusableBlueprint: true },
    [CELL_BP]: { name: "Orokin Cell Blueprint", reusableBlueprint: true },
  };
  const recipe = (
    product: string,
    blueprint: string,
    ingredients: Array<{ uniqueName: string; count: number }>,
    count = 1,
  ): FoundryRecipeItem => ({
    name: "x",
    imageUrl: null,
    count,
    uniqueName: blueprint,
    productUniqueName: product,
    isIngredient: true,
    category: "Misc",
    ingredients,
    buildPrice: 0,
    buildTime: 0,
  });
  const noctrul = recipe(NOCTRUL, NOCTRUL_BP, [{ uniqueName: GEM, count: 10 }]);

  it("needs as many runs as the shortfall takes, not one batch (Battacor wants 25, a run makes 10)", () => {
    const need = [{ uniqueName: NOCTRUL, units: 25 }];
    expect(canCraftShortfall(need, [], [noctrul], new Map([[GEM, 10]]), db)).toBe(false);
    expect(canCraftShortfall(need, [], [noctrul], new Map([[GEM, 29]]), db)).toBe(false);
    expect(canCraftShortfall(need, [], [noctrul], new Map([[GEM, 30]]), db)).toBe(true);
  });

  it("spends a consumed blueprint once per run", () => {
    const consumed = { ...db, [NOCTRUL_BP]: { name: "bp" } };
    const need = [{ uniqueName: NOCTRUL, units: 25 }];
    const owned = new Map([[GEM, 100]]);
    expect(canCraftShortfall(need, [], [{ ...noctrul, count: 2 }], owned, consumed)).toBe(false);
    expect(canCraftShortfall(need, [], [{ ...noctrul, count: 3 }], owned, consumed)).toBe(true);
  });

  it("lets two resources share one input only once (Vectis: Neurode and Orokin Cell both eat Alloy Plate)", () => {
    const recipes = [
      recipe(NEURODE, NEURODE_BP, [{ uniqueName: PLATE, count: 50_000 }]),
      recipe(CELL, CELL_BP, [{ uniqueName: PLATE, count: 50_000 }]),
    ];
    const single = [
      { uniqueName: NEURODE, units: 1 },
      { uniqueName: CELL, units: 1 },
    ];
    expect(canCraftShortfall(single, [], recipes, new Map([[PLATE, 50_000]]), db)).toBe(false);
    expect(canCraftShortfall(single, [], recipes, new Map([[PLATE, 100_000]]), db)).toBe(true);
  });

  it("leaves the final recipe's own ingredient out of what a resource recipe may eat", () => {
    const recipes = [recipe(NEURODE, NEURODE_BP, [{ uniqueName: PLATE, count: 100 }])];
    const need = [{ uniqueName: NEURODE, units: 1 }];
    const owned = new Map([[PLATE, 150]]);
    // The final build keeps 100 Plate for itself, so 50 is left for the Neurode run.
    expect(canCraftShortfall(need, [{ uniqueName: PLATE, count: 100 }], recipes, owned, db)).toBe(
      false,
    );
    expect(canCraftShortfall(need, [], recipes, owned, db)).toBe(true);
    expect(canCraftShortfall(need, [{ uniqueName: PLATE, count: 50 }], recipes, owned, db)).toBe(
      true,
    );
  });

  it("is false for a shortfall with no recipe, and when nothing is short", () => {
    const owned = new Map([[GEM, 1000]]);
    expect(
      canCraftShortfall([{ uniqueName: "/Lotus/Nope", units: 1 }], [], [noctrul], owned, db),
    ).toBe(false);
    expect(canCraftShortfall([], [], [noctrul], owned, db)).toBe(false);
  });

  it("finds a recipe by the Component spelling a set uses", () => {
    const component = NOCTRUL_BP.replace(/Blueprint$/, "Component");
    const recipes = [recipe(NOCTRUL_BP, NOCTRUL_BP, [{ uniqueName: GEM, count: 10 }])];
    const dbNoNum = { ...db, [NOCTRUL_BP]: { name: "bp", reusableBlueprint: true } };
    expect(
      canCraftShortfall(
        [{ uniqueName: component, units: 1 }],
        [],
        recipes,
        new Map([[GEM, 10]]),
        dbNoNum,
      ),
    ).toBe(true);
  });

  it("does not touch the caller's inventory map", () => {
    const owned = new Map([[GEM, 30]]);
    canCraftShortfall([{ uniqueName: NOCTRUL, units: 25 }], [], [noctrul], owned, db);
    expect(owned.get(GEM)).toBe(30);
  });
});
