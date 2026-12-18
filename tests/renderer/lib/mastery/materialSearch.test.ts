import { describe, expect, it } from "vitest";

import { matchesSearch } from "../../../../src/lib/filters";
import {
  collectLocalizedRecipeMaterialNames,
  mergeMaterialKeywords,
} from "../../../../src/lib/mastery/materialSearch";
import type { ItemDbEntry, RecipeData } from "../../../../src/types/inventory";

function recipe(ingredients: RecipeData["ingredients"]): RecipeData {
  return { buildPrice: 15000, buildTime: 43200, num: 1, ingredients };
}

function entry(partial: Partial<ItemDbEntry> & { name: string }): ItemDbEntry {
  return {
    category: "Misc",
    ...partial,
  };
}

describe("mastery material search", () => {
  it("uses English material names when item names are in English", () => {
    const db: Record<string, ItemDbEntry> = {
      "/Lotus/Types/Items/MiscItems/ArgonCrystal": entry({ name: "Argon Crystal" }),
      "/Lotus/Types/Items/WarframeParts/VoltChassis": entry({
        name: "Volt Chassis",
        recipe: recipe([{ uniqueName: "/Lotus/Types/Items/MiscItems/ArgonCrystal", count: 2 }]),
      }),
      "/Lotus/Powersuits/Volt/Volt": entry({
        name: "Volt",
        recipe: recipe([{ uniqueName: "/Lotus/Types/Items/WarframeParts/VoltChassis", count: 1 }]),
      }),
    };

    const materials = collectLocalizedRecipeMaterialNames("/Lotus/Powersuits/Volt/Volt", db);
    expect(materials).toEqual(["Volt Chassis", "Argon Crystal"]);

    const row = {
      name: "Volt",
      keywords: mergeMaterialKeywords({ uniqueName: "/Lotus/Powersuits/Volt/Volt" }, db),
    };
    expect(matchesSearch(row, "argon")).toBe(true);
    expect(matchesSearch(row, "crystal")).toBe(true);
    expect(matchesSearch(row, "cristal")).toBe(false);
  });

  it("uses localized material names matching item displayName (without mixing English)", () => {
    const db: Record<string, ItemDbEntry> = {
      "/Lotus/Types/Items/MiscItems/ArgonCrystal": entry({
        name: "Argon Crystal",
        displayName: "Cristal de argón",
      }),
      "/Lotus/Types/Items/MiscItems/OrokinCell": entry({
        name: "Orokin Cell",
        displayName: "Célula orokin",
      }),
      "/Lotus/Types/Recipes/WeaponBlueprints/BratonBlueprint": entry({
        name: "Braton Blueprint",
        displayName: "Plano de Braton",
        buildsProduct: "/Lotus/Weapons/Tenno/Rifle/Braton",
      }),
      "/Lotus/Weapons/Tenno/Rifle/Braton": entry({
        name: "Braton",
        recipe: recipe([
          { uniqueName: "/Lotus/Types/Items/MiscItems/ArgonCrystal", count: 1 },
          { uniqueName: "/Lotus/Types/Items/MiscItems/OrokinCell", count: 3 },
        ]),
      }),
    };

    const materials = collectLocalizedRecipeMaterialNames(
      "/Lotus/Types/Recipes/WeaponBlueprints/BratonBlueprint",
      db,
    );
    expect(materials).toEqual(["Cristal de argón", "Célula orokin"]);

    const row = {
      name: "Braton",
      keywords: mergeMaterialKeywords(
        {
          uniqueName: "/Lotus/Types/Recipes/WeaponBlueprints/BratonBlueprint",
          keywords: ["Primary"],
        },
        db,
      ),
    };

    // Diacritic-insensitive matching in the active item language (Spanish).
    expect(matchesSearch(row, "argon")).toBe(true);
    expect(matchesSearch(row, "argón")).toBe(true);
    expect(matchesSearch(row, "celula")).toBe(true);
    expect(matchesSearch(row, "cristal")).toBe(true);
    // English-only material words do not match when item names are localized to Spanish.
    expect(matchesSearch(row, "crystal")).toBe(false);
    expect(matchesSearch(row, "cell")).toBe(false);
    // Existing keywords are preserved.
    expect(matchesSearch(row, "primary")).toBe(true);
  });

  it("handles cyclic recipes safely without infinite recursion", () => {
    const db: Record<string, ItemDbEntry> = {
      "/Lotus/A": entry({
        name: "Part A",
        displayName: "Pieza A",
        recipe: recipe([{ uniqueName: "/Lotus/B", count: 1 }]),
      }),
      "/Lotus/B": entry({
        name: "Part B",
        displayName: "Pieza B",
        recipe: recipe([{ uniqueName: "/Lotus/A", count: 1 }]),
      }),
    };

    expect(collectLocalizedRecipeMaterialNames("/Lotus/A", db)).toEqual(["Pieza B", "Pieza A"]);
  });
});
