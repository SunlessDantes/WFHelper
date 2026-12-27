import { PLACE_TAG_PREFIX, type ModInfo } from "../../config/shared/modInfo.js";
import { relicGroupMatchesSearch } from "../../config/shared/relicSearch.js";
import type { RelicQuality } from "../../config/shared/relicPlannerView.js";
import type { FoundryState } from "../types/filters.js";
import type {
  InventoryGroup,
  ItemDbEntry,
  MasteryStatus,
  ParsedItem,
  PartType,
} from "../types/inventory.js";
import type { RelicGroup } from "../types/relics.js";
import type { ArchonShardSlot } from "./inventory/archonShards.js";
import { describeEquippedOn, indexEquippedOn, usesAtRank } from "./inventory/equippedOn.js";
import { isUnownedRow, modDbKey, modSetLabel, modSlotOf } from "./inventory/modCollection.js";
import type { SafetyVerdict, SafetyVerdictLookup } from "./inventory/safetyRules.js";
import {
  compileSearchQuery,
  matchesNumeric,
  parseNumericComparison,
  type NumericComparison,
  type SearchQueryAdapter,
} from "./searchQuery.js";

type EquippedOnIndex = ReturnType<typeof indexEquippedOn>;
type SuitShardEntry = { slots: ArchonShardSlot[]; filled: number };

/** Unified shape for shared search queries across Inventory, Mastery, Foundry, Rivens, and Market. */
export interface SearchableItem {
  name: string;
  displayName?: string;
  category?: string;
  categoryLabel?: string;
  dbCategory?: string;
  itemType?: string;
  productCategory?: string;
  internalName?: string;
  uniqueName?: string;
  keywords?: string[];
  isPrime?: boolean;
  rank?: number;
  maxRank?: number;
  status?: MasteryStatus | string;
  platinum?: number | null;
  ducats?: number | null;
  amount?: number | null;
  combinedAmount?: number | null;
  ducatonator?: number | null;
  completeSets?: number | boolean | null;
  missingParts?: number | null;
  partsOwned?: number | null;
  orderPlaced?: boolean;
  parentMastered?: boolean;
  spare?: boolean;
  vaulted?: boolean;
  owned?: boolean;
  currentlyOwned?: boolean;
  partType?: PartType;
  favorite?: boolean;
  equipped?: boolean;
  equippedCount?: number;
  leveledUp?: boolean;
  subsumed?: boolean | undefined;
  count?: number | null;
  time?: number | null;
  disposition?: number | null;
  rerolls?: number | null;
  grade?: string | number | null;
  gradeRank?: number | null;
  attrGradeRank?: number | null;
  masteryXpRemaining?: number | null;
  foundryState?: FoundryState | undefined;
  looseComponent?: boolean;
  inventoryGroup?: InventoryGroup;
  tradable?: boolean;
  masteryReq?: number;
  formaCount?: number;
  incarnonInstalled?: boolean;
  gilded?: boolean;
  needsGilding?: boolean;
  description?: string;
  mod?: ModInfo;
  modSlot?: string;
  modSetName?: string;
  equippedOnNames?: string[];
  shardColors?: string[];
  hasTauforgedShard?: boolean;
  shardCount?: number;
  safetySafe?: number;
  safetyReserved?: number;
  safetyLocked?: boolean;
  rivenType?: string;
  polarity?: string;
  rivenStats?: string[];
  rivenStatEntries?: Array<{
    name: string;
    localizedName?: string;
    value: number;
    positive: boolean;
  }>;
  rivenHasNegative?: boolean;
  rivenAttrGrade?: string;
  orderType?: string;
  orderVisible?: boolean;
  isDirectSell?: boolean;
  buildPrice?: number;
  dropLocations?: string[];
  relicTier?: string;
  relicQuality?: string;
  incarnon?: boolean;
  beam?: boolean;
  speargun?: boolean;
  glaive?: boolean;
  exalted?: boolean;
  modularParts?: string[];
}

const SHARED_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "is",
  "not",
  "has",
  "rank",
  "r",
  "maxrank",
  "mr",
  "mastery",
  "masteryreq",
  "plat",
  "platinum",
  "p",
  "ducats",
  "d",
  "ducatonator",
  "dp",
  "amount",
  "qty",
  "count",
  "combined",
  "sets",
  "missing",
  "safe",
  "reserved",
  "equippedcount",
  "forma",
  "shards",
  "rerolls",
  "rolls",
  "dispo",
  "disposition",
  "grade",
  "attrgrade",
  "time",
  "credits",
  "name",
  "cat",
  "category",
  "type",
  "group",
  "rarity",
  "polarity",
  "pol",
  "set",
  "slot",
  "compat",
  "source",
  "place",
  "drop",
  "on",
  "equippedon",
  "shard",
  "stat",
  "weapon",
  "tier",
  "era",
  "quality",
  "refinement",
  "desc",
  "description",
  "id",
]);

const POLARITY_ALIASES: Readonly<Record<string, string>> = {
  v: "madurai",
  madurai: "madurai",
  d: "vazarin",
  vazarin: "vazarin",
  "-": "naramon",
  dash: "naramon",
  naramon: "naramon",
  "=": "zenurik",
  zenurik: "zenurik",
  r: "unairu",
  unairu: "unairu",
  y: "penjaga",
  penjaga: "penjaga",
  o: "umbra",
  umbra: "umbra",
  omni: "omni",
  universal: "universal",
  aura: "aura",
};

const SHARD_COLOR_ALIASES: Readonly<Record<string, string>> = {
  red: "crimson",
  crimson: "crimson",
  yellow: "amber",
  amber: "amber",
  blue: "azure",
  azure: "azure",
  green: "emerald",
  emerald: "emerald",
  orange: "topaz",
  topaz: "topaz",
  purple: "violet",
  violet: "violet",
};

const GRADE_SCALE: Readonly<Record<string, number>> = {
  F: 1,
  D: 2,
  "C-": 3,
  C: 4,
  "C+": 5,
  "B-": 6,
  B: 7,
  "B+": 8,
  "A-": 9,
  A: 10,
  "A+": 11,
  S: 12,
};

const ATTR_GRADE_SCALE: Readonly<Record<string, number>> = {
  bad: 1,
  ok: 2,
  good: 3,
  great: 4,
};

const TIME_WITH_UNIT_RE = /^(>=|<=|!=|>|<|=)?(-?\d+(?:\.\d+)?)(s|m|h|d)$/i;

function normalizePolarity(value: string): string {
  const lower = value.trim().toLowerCase().replace(/^ap_/, "");
  if (lower === "attack") return "madurai";
  if (lower === "defense") return "vazarin";
  if (lower === "tactic") return "naramon";
  if (lower === "power") return "zenurik";
  if (lower === "ward") return "unairu";
  if (lower === "precept") return "penjaga";
  return POLARITY_ALIASES[lower] ?? lower;
}

function includesFolded(field: string | undefined, needle: string): boolean {
  return typeof field === "string" && field.toLowerCase().includes(needle);
}

function itemIsMastered(item: SearchableItem): boolean {
  if (item.status) return item.status === "mastered";
  if (typeof item.rank === "number" && typeof item.maxRank === "number") {
    return item.maxRank > 0 && item.rank >= item.maxRank;
  }
  return false;
}

function itemIsOwned(item: SearchableItem): boolean {
  if (typeof item.owned === "boolean") return item.owned;
  if (typeof item.currentlyOwned === "boolean") return item.currentlyOwned;
  return !isUnownedRow(item);
}

function itemIsCategory(item: SearchableItem, pattern: RegExp): boolean {
  return (
    pattern.test(item.category ?? "") ||
    pattern.test(item.categoryLabel ?? "") ||
    pattern.test(item.dbCategory ?? "") ||
    pattern.test(item.inventoryGroup ?? "")
  );
}

function itemTypeLower(item: SearchableItem): string {
  return (item.itemType ?? "").trim().toLowerCase();
}

function rivenTypeLower(item: SearchableItem): string {
  return (item.rivenType ?? "").trim().toLowerCase();
}

function isMeleeRow(item: SearchableItem): boolean {
  return (
    itemIsCategory(item, /^melee$/i) ||
    item.productCategory === "Melee" ||
    rivenTypeLower(item) === "melee" ||
    rivenTypeLower(item) === "zaw"
  );
}

function itemQuantity(item: SearchableItem): number | null {
  if (typeof item.combinedAmount === "number") return item.combinedAmount;
  if (typeof item.amount === "number") return item.amount;
  if (typeof item.count === "number") return item.count;
  return null;
}

function matchIsFlag(item: SearchableItem, flagRaw: string): boolean {
  const flag = flagRaw.trim().toLowerCase();
  switch (flag) {
    case "mod":
    case "mods":
      return item.inventoryGroup === "mods" || itemIsCategory(item, /^mods?$/i);
    case "arcane":
    case "arcanes":
      return item.inventoryGroup === "arcanes" || itemIsCategory(item, /^arcanes?$/i);
    case "relic":
    case "relics":
      return item.inventoryGroup === "relics" || itemIsCategory(item, /^relics?$/i);
    case "warframe":
    case "warframes":
    case "frame":
      return itemIsCategory(item, /warframe/i);
    case "weapon":
    case "weapons":
      return itemIsCategory(
        item,
        /primary|secondary|melee|rifle|shotgun|pistol|arch-?gun|arch-?melee|amp|kitgun|zaw/i,
      );
    case "primary":
      return (
        itemIsCategory(item, /^primary$/i) ||
        (item.productCategory === "LongGuns" && !isMeleeRow(item)) ||
        rivenTypeLower(item) === "rifle" ||
        rivenTypeLower(item) === "shotgun"
      );
    case "secondary":
      return (
        itemIsCategory(item, /^secondary$/i) ||
        rivenTypeLower(item) === "pistol" ||
        rivenTypeLower(item) === "kitgun"
      );
    case "melee":
      return isMeleeRow(item);
    case "rifle":
      return (
        (itemTypeLower(item) === "rifle" && !isMeleeRow(item)) || rivenTypeLower(item) === "rifle"
      );
    case "shotgun":
      return itemTypeLower(item) === "shotgun" || rivenTypeLower(item) === "shotgun";
    case "bow":
      return itemTypeLower(item) === "bow";
    case "sniper":
      return itemTypeLower(item) === "sniper";
    case "launcher":
      return itemTypeLower(item) === "launcher";
    case "speargun":
    case "spearguns":
      return (
        item.speargun === true ||
        ((itemIsCategory(item, /^primary$/i) || item.productCategory === "LongGuns") &&
          !isMeleeRow(item) &&
          (/spear|crpbeferrox|primeafentis|primescourge/i.test(
            item.uniqueName ?? item.internalName ?? "",
          ) ||
            /\bspeargun\b/i.test(item.description ?? "")))
      );
    case "beam":
      return (
        item.beam === true ||
        (item.modularParts?.some((part) => /^(gaze|vermisplicer)$/i.test(part)) ?? false)
      );
    case "glaive":
    case "glaives":
      return (
        item.glaive === true ||
        (isMeleeRow(item) &&
          !/\/hammer\//i.test(item.uniqueName ?? item.internalName ?? "") &&
          /glaive|boomerang|codapathocyst|primekestrel/i.test(
            item.uniqueName ?? item.internalName ?? "",
          ))
      );
    case "companionweapon":
    case "companionweapons":
    case "sentinelweapon":
    case "sentinelweapons":
      return (
        item.productCategory === "SentinelWeapons" ||
        itemTypeLower(item) === "companion weapon" ||
        (item.keywords?.some((kw) => kw.toLowerCase() === "sentinelweapons") ?? false) ||
        /\/sentinelweapons\//i.test(item.uniqueName ?? item.internalName ?? "") ||
        rivenTypeLower(item) === "sentinel" ||
        rivenTypeLower(item) === "companion weapon"
      );
    case "pistol":
      return (
        ((itemTypeLower(item) === "pistol" || itemTypeLower(item) === "dual pistols") &&
          item.productCategory !== "OperatorAmps") ||
        rivenTypeLower(item) === "pistol"
      );
    case "dualpistols":
    case "dual":
    case "dual_pistols":
      return itemTypeLower(item) === "dual pistols";
    case "throwing":
    case "thrown":
      return itemTypeLower(item) === "throwing";
    case "kitgun":
      return (
        /kitgun/i.test(item.categoryLabel ?? "") ||
        /kitgun/i.test(item.itemType ?? "") ||
        rivenTypeLower(item) === "kitgun"
      );
    case "zaw":
      return (
        /\bzaw\b/i.test(item.categoryLabel ?? "") ||
        /\bzaw\b/i.test(item.itemType ?? "") ||
        rivenTypeLower(item) === "zaw"
      );
    case "archgun":
    case "arch-gun":
      return (
        itemIsCategory(item, /^arch-?gun$/i) ||
        itemTypeLower(item) === "arch-gun" ||
        item.productCategory === "SpaceGuns" ||
        rivenTypeLower(item) === "archgun"
      );
    case "archmelee":
    case "arch-melee":
      return (
        itemIsCategory(item, /^arch-?melee$/i) ||
        itemTypeLower(item) === "arch-melee" ||
        item.productCategory === "SpaceMelee"
      );
    case "amp":
    case "amps":
      return (
        itemIsCategory(item, /^amps?$/i) ||
        itemTypeLower(item) === "amp" ||
        item.productCategory === "OperatorAmps"
      );
    case "sentinel":
    case "sentinels":
      return (
        itemIsCategory(item, /^sentinels?$/i) ||
        itemTypeLower(item) === "sentinel" ||
        item.productCategory === "Sentinels"
      );
    case "pet":
    case "pets":
      return (
        itemIsCategory(item, /^(pets?|kubrow|kavat|vulpaphyla|predasite)$/i) ||
        itemTypeLower(item) === "pets" ||
        item.productCategory === "KubrowPets"
      );
    case "kdrive":
    case "k-drive":
      return itemIsCategory(item, /^k-?drive$/i) || /k-?drive/i.test(item.itemType ?? "");
    case "companion":
    case "companions":
      return (
        itemIsCategory(
          item,
          /companion|sentinel|kubrow|kavat|moa|hound|vulpaphyla|predasite|pet/i,
        ) ||
        item.productCategory === "Sentinels" ||
        item.productCategory === "KubrowPets"
      );
    case "archwing":
      return itemIsCategory(item, /archwing|arch-?gun|arch-?melee/i);
    case "necramech":
    case "mech":
      return itemIsCategory(item, /necramech|mech/i);
    case "prime":
      return item.isPrime === true;
    case "nonprime":
    case "normal":
      return item.isPrime === false;
    case "vaulted":
      return item.vaulted === true;
    case "unvaulted":
    case "active":
      return item.vaulted === false;
    case "owned":
      return itemIsOwned(item);
    case "unowned":
    case "missing":
      return !itemIsOwned(item);
    case "equipped":
    case "inuse":
      return item.equipped === true || (item.equippedCount ?? 0) > 0;
    case "mastered":
      return itemIsMastered(item);
    case "unmastered":
      return !itemIsMastered(item);
    case "subsumed":
      return item.subsumed === true;
    case "maxrank":
    case "max":
      return (
        typeof item.maxRank === "number" &&
        item.maxRank > 0 &&
        typeof item.rank === "number" &&
        item.rank >= item.maxRank
      );
    case "unranked":
      return typeof item.rank === "number" && item.rank === 0;
    case "leveled":
      return item.leveledUp === true || (typeof item.rank === "number" && item.rank > 0);
    case "duplicate":
    case "dupe":
    case "dupes":
      return (itemQuantity(item) ?? 0) > 1;
    case "spare":
    case "spares":
      return item.spare === true;
    case "safe":
      return (item.safetySafe ?? 0) > 0;
    case "reserved":
      return (item.safetyReserved ?? 0) > 0;
    case "locked":
      return item.safetyLocked === true;
    case "listed":
    case "ordered":
      return item.orderPlaced === true;
    case "tradable":
    case "tradeable":
      return item.tradable === true;
    case "favorite":
    case "fav":
      return item.favorite === true;
    case "augment":
      return item.mod?.augment === true;
    case "incarnon":
      return item.incarnon === true || item.incarnonInstalled === true;
    case "gilded":
      return item.gilded === true;
    case "ungilded":
      return item.needsGilding === true;
    case "exalted":
      return item.exalted === true || /exalted/i.test(item.itemType ?? "");
    case "sharded":
      return (item.shardCount ?? 0) > 0;
    case "tauforged":
    case "tau":
      return item.hasTauforgedShard === true;
    case "buildable":
      return item.foundryState === "buildable";
    case "claimable":
    case "ready":
      return item.foundryState === "claimable";
    case "component":
    case "part":
      return item.looseComponent === true;
    case "set":
      return typeof item.completeSets === "number"
        ? item.completeSets > 0
        : item.completeSets === true;
    case "sell":
    case "wts":
      return item.orderType === "sell";
    case "buy":
    case "wtb":
      return item.orderType === "buy";
    case "visible":
      return item.orderVisible === true;
    case "hidden":
      return item.orderVisible === false;
    case "direct":
      return item.isDirectSell === true;
    case "auction":
      return item.isDirectSell === false;
    case "intact":
    case "exceptional":
    case "flawless":
    case "radiant":
      return (
        item.relicQuality?.toLowerCase() === flag ||
        includesFolded(item.internalName, flag) ||
        includesFolded(item.name, flag)
      );
    case "parentmastered":
      return item.parentMastered === true;
    default:
      return false;
  }
}

function matchHasFlag(item: SearchableItem, flagRaw: string): boolean {
  const flag = flagRaw.trim().toLowerCase();
  switch (flag) {
    case "forma":
      return (item.formaCount ?? 0) > 0;
    case "shard":
    case "shards":
      return (item.shardCount ?? 0) > 0;
    case "tauforged":
    case "tau":
      return item.hasTauforgedShard === true;
    case "incarnon":
      return item.incarnonInstalled === true || item.incarnon === true;
    case "order":
    case "listing":
      return item.orderPlaced === true;
    case "drops":
    case "drop":
      return (item.dropLocations?.length ?? 0) > 0;
    case "negative":
    case "neg":
    case "curse":
      return item.rivenHasNegative === true;
    case "modular":
      return (item.modularParts?.length ?? 0) > 0;
    default:
      return false;
  }
}

function parseTimeMinutes(rawValue: string): NumericComparison | null {
  const unitMatch = TIME_WITH_UNIT_RE.exec(rawValue.trim());
  if (unitMatch) {
    const op = (unitMatch[1] || "=") as Exclude<NumericComparison["op"], "range">;
    const rawNum = Number(unitMatch[2]);
    if (!Number.isFinite(rawNum)) return null;
    const unit = unitMatch[3].toLowerCase();
    const minutes =
      unit === "s"
        ? rawNum / 60
        : unit === "h"
          ? rawNum * 60
          : unit === "d"
            ? rawNum * 1440
            : rawNum;
    return { op, value: minutes };
  }
  return parseNumericComparison(rawValue);
}

function matchOrderedScale(
  actualLabel: string | undefined,
  rawValue: string,
  scale: Readonly<Record<string, number>>,
  familyPrefixMatch: boolean,
): boolean {
  if (!actualLabel) return false;
  const trimmed = rawValue.trim();
  const opMatch = /^(>=|<=|!=|>|<|=)(.+)$/.exec(trimmed);
  if (opMatch) {
    const op = opMatch[1];
    const targetRaw = opMatch[2].trim();
    const targetRank = scale[targetRaw.toUpperCase()] ?? scale[targetRaw.toLowerCase()];
    const actualRank = scale[actualLabel.toUpperCase()] ?? scale[actualLabel.toLowerCase()];
    if (targetRank == null || actualRank == null) return false;
    return matchesNumeric(actualRank, {
      op: op as Exclude<NumericComparison["op"], "range">,
      value: targetRank,
    });
  }
  const actualUpper = actualLabel.toUpperCase();
  const targetUpper = trimmed.toUpperCase();
  if (familyPrefixMatch && targetUpper.length === 1) {
    return actualUpper.startsWith(targetUpper);
  }
  return actualUpper === targetUpper;
}

function matchPredicate(
  item: SearchableItem,
  key: string,
  rawValue: string,
  numeric: NumericComparison | null,
): boolean {
  const lower = rawValue.trim().toLowerCase();

  switch (key) {
    case "is":
      return matchIsFlag(item, lower);
    case "not":
      return !matchIsFlag(item, lower);
    case "has":
      return matchHasFlag(item, lower);
    case "name":
    case "weapon":
      return includesFolded(item.name, lower) || includesFolded(item.displayName, lower);
    case "id":
      return includesFolded(item.internalName, lower) || includesFolded(item.uniqueName, lower);
    case "cat":
    case "category":
      return includesFolded(item.category, lower) || includesFolded(item.categoryLabel, lower);
    case "type":
      return (
        includesFolded(item.rivenType, lower) ||
        includesFolded(item.orderType, lower) ||
        includesFolded(item.itemType, lower) ||
        includesFolded(item.category, lower) ||
        includesFolded(item.categoryLabel, lower) ||
        includesFolded(item.partType, lower)
      );
    case "group":
      return includesFolded(item.inventoryGroup, lower);
    case "desc":
    case "description":
      return includesFolded(item.description, lower);
    case "rank":
    case "r":
      return numeric ? matchesNumeric(item.rank, numeric) : false;
    case "maxrank":
      return numeric ? matchesNumeric(item.maxRank, numeric) : false;
    case "mr":
    case "mastery":
    case "masteryreq":
      return numeric ? matchesNumeric(item.masteryReq, numeric) : false;
    case "plat":
    case "platinum":
    case "p":
      return numeric ? matchesNumeric(item.platinum, numeric) : false;
    case "ducats":
    case "d":
      return numeric ? matchesNumeric(item.ducats, numeric) : false;
    case "ducatonator":
    case "dp": {
      const dp =
        typeof item.ducatonator === "number"
          ? item.ducatonator
          : typeof item.ducats === "number" &&
              typeof item.platinum === "number" &&
              item.platinum > 0
            ? item.ducats / item.platinum
            : null;
      return numeric ? matchesNumeric(dp, numeric) : false;
    }
    case "amount":
    case "qty":
    case "count":
      return numeric ? matchesNumeric(itemQuantity(item), numeric) : false;
    case "combined":
      return numeric ? matchesNumeric(item.combinedAmount ?? item.amount, numeric) : false;
    case "sets": {
      const sets =
        typeof item.completeSets === "number"
          ? item.completeSets
          : item.completeSets === true
            ? 1
            : 0;
      return numeric ? matchesNumeric(sets, numeric) : false;
    }
    case "missing":
      return numeric ? matchesNumeric(item.missingParts, numeric) : false;
    case "safe":
      return numeric ? matchesNumeric(item.safetySafe, numeric) : false;
    case "reserved":
      return numeric ? matchesNumeric(item.safetyReserved, numeric) : false;
    case "equippedcount":
      return numeric ? matchesNumeric(item.equippedCount, numeric) : false;
    case "forma":
      return numeric ? matchesNumeric(item.formaCount ?? 0, numeric) : false;
    case "shards":
      return numeric ? matchesNumeric(item.shardCount ?? 0, numeric) : false;
    case "rerolls":
    case "rolls":
      return numeric ? matchesNumeric(item.rerolls, numeric) : false;
    case "dispo":
    case "disposition":
      return numeric ? matchesNumeric(item.disposition, numeric) : false;
    case "credits":
      return numeric ? matchesNumeric(item.buildPrice, numeric) : false;
    case "time": {
      const cmp = parseTimeMinutes(rawValue);
      if (!cmp || typeof item.time !== "number") return false;
      return matchesNumeric(item.time / 60_000, cmp);
    }
    case "grade":
      return matchOrderedScale(
        typeof item.grade === "string" ? item.grade : undefined,
        rawValue,
        GRADE_SCALE,
        true,
      );
    case "attrgrade":
      return matchOrderedScale(item.rivenAttrGrade, rawValue, ATTR_GRADE_SCALE, false);
    case "rarity":
      return includesFolded(item.mod?.rarity, lower);
    case "polarity":
    case "pol": {
      const want = normalizePolarity(lower);
      const actualMod = item.mod?.polarity ? normalizePolarity(item.mod.polarity) : "";
      const actualRiven = item.polarity ? normalizePolarity(item.polarity) : "";
      return actualMod === want || actualRiven === want;
    }
    case "set":
      return includesFolded(item.modSetName, lower) || includesFolded(item.mod?.set, lower);
    case "slot":
      return includesFolded(item.modSlot, lower);
    case "compat":
      return includesFolded(item.mod?.compat, lower);
    case "source":
      return item.mod?.sources.some((tag) => tag.toLowerCase() === lower) ?? false;
    case "place": {
      const placeTag = `${PLACE_TAG_PREFIX}${lower}`;
      return (
        item.mod?.sources.some((tag) => {
          const t = tag.toLowerCase();
          return t === placeTag || (t.startsWith(PLACE_TAG_PREFIX) && t.includes(lower));
        }) ?? false
      );
    }
    case "drop":
      return (
        item.dropLocations?.some((loc) => includesFolded(loc, lower)) ??
        item.mod?.sources.some((tag) => includesFolded(tag, lower)) ??
        false
      );
    case "on":
    case "equippedon":
      return item.equippedOnNames?.some((name) => includesFolded(name, lower)) ?? false;
    case "shard":
      if (lower === "tau" || lower === "tauforged") return item.hasTauforgedShard === true;
      return item.shardColors?.includes(SHARD_COLOR_ALIASES[lower] ?? lower) ?? false;
    case "stat": {
      const trimmed = rawValue.trim();
      let statNeedle = lower;
      let statCmp: NumericComparison | null = null;
      const lastColon = trimmed.lastIndexOf(":");
      if (lastColon > 0) {
        const parsed = parseNumericComparison(trimmed.slice(lastColon + 1));
        if (parsed) {
          statNeedle = trimmed.slice(0, lastColon).trim().toLowerCase();
          statCmp = parsed;
        }
      } else {
        const shorthand = /^(.+?)(>=|<=|!=|>|<|=)(-?\d+(?:\.\d+)?(?:\.\.-?\d+(?:\.\d+)?)?)$/.exec(
          trimmed,
        );
        if (shorthand) {
          const parsed = parseNumericComparison(`${shorthand[2]}${shorthand[3]}`);
          if (parsed) {
            statNeedle = shorthand[1].trim().toLowerCase();
            statCmp = parsed;
          }
        }
      }
      if (statCmp) {
        return (
          item.rivenStatEntries?.some(
            (entry) =>
              (includesFolded(entry.name, statNeedle) ||
                includesFolded(entry.localizedName, statNeedle)) &&
              matchesNumeric(entry.value, statCmp),
          ) ?? false
        );
      }
      return (
        (item.rivenStatEntries?.some(
          (entry) =>
            includesFolded(entry.name, statNeedle) ||
            includesFolded(entry.localizedName, statNeedle),
        ) ??
          false) ||
        (item.rivenStats?.some((stat) => includesFolded(stat, statNeedle)) ?? false)
      );
    }
    case "tier":
    case "era":
      return (
        item.relicTier?.toLowerCase() === lower ||
        (item.inventoryGroup === "relics" && includesFolded(item.name, lower))
      );
    case "quality":
    case "refinement":
      return (
        item.relicQuality?.toLowerCase() === lower ||
        (item.inventoryGroup === "relics" && includesFolded(item.name, lower))
      );
    default:
      return false;
  }
}

export const SHARED_ITEM_SEARCH_ADAPTER: SearchQueryAdapter<SearchableItem> = {
  knownKeys: SHARED_KNOWN_KEYS,
  matchText(item, rawText): boolean {
    const query = rawText.trim().toLowerCase();
    if (!query) return true;
    if (includesFolded(item.name, query)) return true;
    if (includesFolded(item.displayName, query)) return true;
    if (includesFolded(item.category, query)) return true;
    if (includesFolded(item.categoryLabel, query)) return true;
    if (includesFolded(item.internalName, query)) return true;
    if (!Array.isArray(item.keywords)) return false;
    return item.keywords.some((keyword) => includesFolded(keyword, query));
  },
  matchPredicate,
};

/** Attaches lazy DB/store metadata onto inventory rows only when a structured query is active. */
export function enrichInventoryItemsForSearch<T extends ParsedItem>(
  items: T[],
  itemDb: Record<string, ItemDbEntry>,
  equippedOnByMod: EquippedOnIndex,
  archonShardsBySuit: Map<string, SuitShardEntry[]>,
  safetyVerdicts: SafetyVerdictLookup,
  getVerdict: (item: ParsedItem, verdicts: SafetyVerdictLookup) => SafetyVerdict | null,
): Array<T & SearchableItem> {
  return items.map((item) => {
    const baseKey = item.uniqueName || modDbKey(item.internalName);
    const db = itemDb[baseKey] ?? itemDb[item.internalName];
    const mod = db?.mod;
    const modSlot = mod ? modSlotOf(db) : undefined;
    const modSetName = mod?.set ? modSetLabel(mod.set) : undefined;

    const uses = equippedOnByMod.get(baseKey);
    let equippedOnNames: string[] | undefined;
    if (uses && uses.length > 0) {
      const rank = item.inventoryKey ? item.rank : null;
      const groups = describeEquippedOn(usesAtRank(uses, rank), itemDb);
      const names = new Set<string>();
      for (const group of groups) {
        for (const row of group.rows) {
          if (row.name) names.add(row.name);
          if (row.displayName) names.add(row.displayName);
        }
      }
      if (names.size > 0) equippedOnNames = [...names];
    }

    const shardCopies = archonShardsBySuit.get(baseKey);
    let shardColors: string[] | undefined;
    let hasTauforgedShard: boolean | undefined;
    let shardCount: number | undefined;
    if (shardCopies && shardCopies.length > 0) {
      const colors = new Set<string>();
      let count = 0;
      let tau = false;
      for (const copy of shardCopies) {
        count += copy.filled;
        for (const slot of copy.slots) {
          if (slot.color) colors.add(slot.color);
          if (slot.tauforged) tau = true;
        }
      }
      shardColors = [...colors];
      hasTauforgedShard = tau;
      shardCount = count;
    }

    const verdict = getVerdict(item, safetyVerdicts);
    const safetyLocked = verdict?.reservations.some((r) => r.rule === "lock") ?? false;

    const dropLocations =
      Array.isArray(item.drops) && item.drops.length > 0
        ? item.drops.map((d) => d.location).filter((loc): loc is string => typeof loc === "string")
        : Array.isArray(db?.drops) && db.drops.length > 0
          ? db.drops.map((d) => d.location).filter((loc): loc is string => typeof loc === "string")
          : undefined;

    const relicMatch =
      item.inventoryGroup === "relics"
        ? /^(Lith|Meso|Neo|Axi|Requiem|Omnia)\b.*?(Intact|Exceptional|Flawless|Radiant)?$/i.exec(
            item.name,
          )
        : null;

    const isExalted =
      db?.exalted === true || (typeof db?.type === "string" && /exalted/i.test(db.type));

    return {
      ...item,
      ...(typeof db?.type === "string" && db.type.length > 0 ? { itemType: db.type } : {}),
      ...(typeof db?.productCategory === "string" && db.productCategory.length > 0
        ? { productCategory: db.productCategory }
        : {}),
      ...(typeof db?.category === "string" && db.category.length > 0
        ? { dbCategory: db.category }
        : {}),
      ...(mod ? { mod } : {}),
      ...(modSlot ? { modSlot } : {}),
      ...(modSetName ? { modSetName } : {}),
      ...(equippedOnNames ? { equippedOnNames } : {}),
      ...(shardColors ? { shardColors } : {}),
      ...(hasTauforgedShard !== undefined ? { hasTauforgedShard } : {}),
      ...(shardCount !== undefined ? { shardCount } : {}),
      ...(verdict ? { safetySafe: verdict.safe, safetyReserved: verdict.reserved } : {}),
      ...(safetyLocked ? { safetyLocked: true } : {}),
      ...(db?.incarnon ? { incarnon: true } : {}),
      ...(db?.beam ? { beam: true } : {}),
      ...(db?.speargun ? { speargun: true } : {}),
      ...(db?.glaive ? { glaive: true } : {}),
      ...(isExalted ? { exalted: true } : {}),
      ...(dropLocations ? { dropLocations } : {}),
      ...(relicMatch?.[1] ? { relicTier: relicMatch[1].toLowerCase() } : {}),
      ...(relicMatch?.[2] ? { relicQuality: relicMatch[2].toLowerCase() } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// RelicsView query adapter
// ---------------------------------------------------------------------------

interface RelicQueryContext {
  group: RelicGroup;
  name: string;
  tier: string;
  vaulted: boolean;
  ownedTotal: number;
  plat: number | null;
  goldPlat: number | null;
  ducat: number | null;
  neededCount?: number | null;
  ownedByQuality: Partial<Record<RelicQuality, number>> | null | undefined;
  hasNeededReward: boolean;
}

export const RELIC_SEARCH_KNOWN_KEYS: ReadonlySet<string> = new Set([
  "is",
  "not",
  "tier",
  "era",
  "quality",
  "refinement",
  "owned",
  "amount",
  "qty",
  "count",
  "ev",
  "plat",
  "platinum",
  "p",
  "gold",
  "ducats",
  "ducat",
  "d",
  "needed",
  "reward",
  "name",
]);

function relicMatchesText(
  row: RelicQueryContext,
  text: string,
  qualityLabels?: Partial<Record<RelicQuality, string>>,
): boolean {
  return relicGroupMatchesSearch(row.group, text, {
    ...(qualityLabels ? { qualityLabels } : {}),
    ownedCounts: row.ownedByQuality,
  });
}

export function createRelicSearchMatcher(
  rawQuery: string,
  qualityLabels?: Partial<Record<RelicQuality, string>>,
): (row: RelicQueryContext) => boolean {
  const adapter: SearchQueryAdapter<RelicQueryContext> = {
    knownKeys: RELIC_SEARCH_KNOWN_KEYS,
    matchText: (row, text) => relicMatchesText(row, text, qualityLabels),
    matchPredicate(row, key, rawValue, numeric): boolean {
      const lower = rawValue.trim().toLowerCase();
      switch (key) {
        case "is":
        case "not": {
          const hit = (() => {
            switch (lower) {
              case "vaulted":
                return row.vaulted;
              case "unvaulted":
              case "active":
                return !row.vaulted;
              case "owned":
                return row.ownedTotal > 0;
              case "unowned":
              case "missing":
                return row.ownedTotal === 0;
              case "needed":
                return row.hasNeededReward;
              case "intact":
              case "exceptional":
              case "flawless":
              case "radiant":
                return (row.ownedByQuality?.[lower as RelicQuality] ?? 0) > 0;
              default:
                return false;
            }
          })();
          return key === "not" ? !hit : hit;
        }
        case "tier":
        case "era":
          return row.tier.toLowerCase() === lower;
        case "quality":
        case "refinement":
          return (row.ownedByQuality?.[lower as RelicQuality] ?? 0) > 0;
        case "owned":
        case "amount":
        case "qty":
        case "count":
          return numeric ? matchesNumeric(row.ownedTotal, numeric) : false;
        case "ev":
        case "plat":
        case "platinum":
        case "p":
          return numeric ? matchesNumeric(row.plat, numeric) : false;
        case "gold":
          return numeric ? matchesNumeric(row.goldPlat, numeric) : false;
        case "ducats":
        case "ducat":
        case "d":
          return numeric ? matchesNumeric(row.ducat, numeric) : false;
        case "needed":
          if (numeric)
            return matchesNumeric(row.neededCount ?? (row.hasNeededReward ? 1 : 0), numeric);
          return lower === "yes" || lower === "true" ? row.hasNeededReward : !row.hasNeededReward;
        case "reward":
        case "name":
          return relicMatchesText(row, lower, qualityLabels);
        default:
          return false;
      }
    },
  };
  return compileSearchQuery(rawQuery, adapter);
}
