import { itemLabel } from "../itemLabel.js";
import type { ItemDbEntry } from "../../types/inventory.js";

const LEAF_RESOURCE_PREFIXES = ["/Lotus/Types/Items/MiscItems/", "/Lotus/Types/Items/Research/"];
const MAX_WALK_DEPTH = 4;

const localizedMaterialCache = new WeakMap<Record<string, ItemDbEntry>, Map<string, string[]>>();

function isLeafResource(uniqueName: string): boolean {
  return LEAF_RESOURCE_PREFIXES.some((prefix) => uniqueName.startsWith(prefix));
}

function walkLocalizedMaterialNames(
  uniqueName: string,
  itemDb: Record<string, ItemDbEntry>,
  depth: number,
  visited: Set<string>,
  out: Set<string>,
): void {
  if (depth > MAX_WALK_DEPTH || visited.has(uniqueName)) return;
  visited.add(uniqueName);
  const direct = itemDb[uniqueName];
  const recipe =
    direct?.recipe ?? (direct?.buildsProduct ? itemDb[direct.buildsProduct]?.recipe : undefined);
  if (!recipe) return;

  for (const ing of recipe.ingredients) {
    const label = itemLabel(itemDb[ing.uniqueName]);
    if (label) out.add(label);
    if (!isLeafResource(ing.uniqueName)) {
      walkLocalizedMaterialNames(ing.uniqueName, itemDb, depth + 1, visited, out);
    }
  }
}

/**
 * Collects crafting material names in the active item-name language (matching
 * `itemLabel`, i.e. localized `displayName` when set or English `name`).
 */
export function collectLocalizedRecipeMaterialNames(
  uniqueName: string,
  itemDb: Record<string, ItemDbEntry>,
): string[] {
  let cache = localizedMaterialCache.get(itemDb);
  if (!cache) {
    cache = new Map();
    localizedMaterialCache.set(itemDb, cache);
  }
  const hit = cache.get(uniqueName);
  if (hit) return hit;

  const out = new Set<string>();
  walkLocalizedMaterialNames(uniqueName, itemDb, 0, new Set(), out);
  const list = [...out];
  cache.set(uniqueName, list);
  return list;
}

export function mergeMaterialKeywords(
  item: { uniqueName?: string | undefined; keywords?: string[] | undefined },
  itemDb: Record<string, ItemDbEntry>,
): string[] {
  const materialNames = item.uniqueName
    ? collectLocalizedRecipeMaterialNames(item.uniqueName, itemDb)
    : [];
  if (materialNames.length === 0) return item.keywords ?? [];
  return item.keywords?.length ? [...new Set([...item.keywords, ...materialNames])] : materialNames;
}
