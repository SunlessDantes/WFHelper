import type { ParsedItem } from "../../types/inventory.js";
import type { InventoryFilterTab } from "../inventoryMarket.js";
import { isFounderItem } from "../masteryCategories.js";
import { CATEGORIES, MODULAR_PART_PATH } from "./itemClassification.js";
import { MISSING_SUFFIX, modDbKey } from "./modCollection.js";

interface EquipmentOptions {
  tab: InventoryFilterTab;
  enabled: boolean;
  inventoryLoaded: boolean;
  hideFounder: boolean;
}

const categories = new Map(CATEGORIES.map(({ cat, label }) => [cat, label]));

function isModularPart(path: string): boolean {
  // Complete amps and companion weapons can share a directory with loose parts.
  if (/\/(?:OperatorAmps?|OperatorAmplifiers?)\//i.test(path)) {
    return /\/(?:Barrels?|Chassis|Grips?|Prisms?|Scaffolds?|Braces?)\/|(?:Barrel|Prism|Scaffold|Brace)$/i.test(
      path,
    );
  }
  if (/\/(?:MoaPets|ZanukaPets)\//i.test(path)) return /PetParts?\//i.test(path);
  return MODULAR_PART_PATH.test(path) || /\/(?:InfZaw|ModularPistol|ModularPrimary)/i.test(path);
}

function buildMissingEquipment(
  items: readonly ParsedItem[],
  owned: readonly ParsedItem[],
  hideFounder: boolean,
): ParsedItem[] {
  const keys = new Set<string>();
  const names = new Set<string>();
  for (const item of owned) {
    if ((item.amount ?? 1) <= 0 || item.inventoryGroup === "full_sets") continue;
    keys.add(modDbKey(item.internalName));
    if (item.uniqueName) keys.add(item.uniqueName);
    names.add(item.name.trim().toLowerCase());
    if (item.displayName) names.add(item.displayName.trim().toLowerCase());
  }

  const rows: ParsedItem[] = [];
  for (const item of items) {
    const { uniqueName, name } = item;
    if (item.currentlyOwned !== false || !uniqueName || keys.has(uniqueName)) continue;
    if (isModularPart(uniqueName) || (hideFounder && isFounderItem(name))) continue;
    const nameKey = name.trim().toLowerCase();
    if (!nameKey || names.has(nameKey)) continue;
    if (item.displayName && names.has(item.displayName.trim().toLowerCase())) continue;
    keys.add(uniqueName);
    names.add(nameKey);
    const category = item.category.toLowerCase();
    rows.push({
      ...item,
      internalName: uniqueName,
      inventoryKey: `${uniqueName}${MISSING_SUFFIX}`,
      inventoryGroup: "equipment",
      category,
      categoryLabel: categories.get(category) ?? item.category,
      partType: item.isPrime ? "prime" : "normal",
      amount: 0,
      combinedAmount: 0,
      rank: 0,
      favorite: false,
      equipped: false,
      equippedIn: [],
      leveledUp: false,
      ducats: null,
      keywords: [...(item.keywords ?? []), "missing"],
    });
  }
  return rows;
}

export function createMissingEquipmentSelector() {
  let previous:
    | {
        items: readonly ParsedItem[];
        owned: readonly ParsedItem[];
        hideFounder: boolean;
        rows: ParsedItem[];
      }
    | undefined;

  return (
    items: readonly ParsedItem[] | undefined,
    owned: readonly ParsedItem[],
    { tab, enabled, inventoryLoaded, hideFounder }: EquipmentOptions,
  ): ParsedItem[] => {
    if (!enabled || !inventoryLoaded || tab !== "equipment" || !items) return [];
    if (
      previous?.items === items &&
      previous.owned === owned &&
      previous.hideFounder === hideFounder
    ) {
      return previous.rows;
    }
    const rows = buildMissingEquipment(items, owned, hideFounder);
    previous = { items, owned, hideFounder, rows };
    return rows;
  };
}
