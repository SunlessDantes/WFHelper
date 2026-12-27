import { describe, expect, it } from "vitest";

import { matchesSearch } from "../../../src/lib/filters.js";
import {
  RELIC_SEARCH_KNOWN_KEYS,
  SHARED_ITEM_SEARCH_ADAPTER,
  createRelicSearchMatcher,
  type SearchableItem,
} from "../../../src/lib/searchAdapters.js";
import {
  compileSearchQuery,
  extractPlainSearchText,
  getSearchQuerySuggestions,
  hasStructuredSearchSyntax,
  matchesNumeric,
  parseNumericComparison,
  replaceTokenAtCursor,
} from "../../../src/lib/searchQuery.js";
import type { RelicGroup } from "../../../src/types/relics.js";

const SERRATION: SearchableItem = {
  name: "Serration",
  displayName: "Einkerbung",
  internalName: "/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod#r8m10",
  category: "mods",
  categoryLabel: "Mod",
  inventoryGroup: "mods",
  rank: 8,
  maxRank: 10,
  amount: 1,
  combinedAmount: 3,
  equipped: true,
  equippedCount: 1,
  equippedOnNames: ["Rhino Prime", "Braton Prime"],
  platinum: 18,
  tradable: true,
  safetySafe: 2,
  safetyReserved: 1,
  mod: {
    rarity: "Uncommon",
    polarity: "AP_ATTACK",
    compat: "Rifle",
    sources: ["enemy", "mission", "place:Earth", "mission@Earth"],
  },
  modSlot: "primary",
};

const SYNTH_MOD: SearchableItem = {
  name: "Synth Deconstruct",
  internalName: "/Lotus/Upgrades/Mods/Sets/Synth/SentinelSynthDeconstructMod#r5m5",
  category: "mods",
  categoryLabel: "Mod",
  inventoryGroup: "mods",
  rank: 5,
  maxRank: 5,
  amount: 1,
  combinedAmount: 1,
  equipped: false,
  platinum: 25,
  tradable: true,
  safetySafe: 1,
  safetyLocked: true,
  mod: {
    rarity: "Rare",
    polarity: "AP_ATTACK",
    set: "Synth",
    compat: "COMPANION",
    sources: ["bounty", "place:Venus", "bounty@Venus"],
  },
  modSlot: "companion",
  modSetName: "Synth",
};

const RHINO_PRIME: SearchableItem = {
  name: "Rhino Prime",
  internalName: "/Lotus/Powersuits/Rhino/RhinoPrime",
  category: "Warframes",
  categoryLabel: "Warframe",
  inventoryGroup: "equipment",
  isPrime: true,
  vaulted: true,
  status: "mastered",
  subsumed: false,
  formaCount: 4,
  shardColors: ["crimson", "amber"],
  hasTauforgedShard: true,
  shardCount: 3,
  incarnonInstalled: false,
  gilded: false,
  masteryReq: 0,
};

const RIVEN: SearchableItem = {
  name: "Torid",
  displayName: "Torid Crita-visitis",
  category: "rivens",
  rivenType: "Rifle",
  polarity: "madurai",
  rerolls: 12,
  disposition: 1.3,
  grade: "A+",
  rivenAttrGrade: "Great",
  rivenStats: ["Critical Chance", "Toxin", "Zoom"],
  rivenStatEntries: [
    { name: "Critical Chance", localizedName: "Critical Chance", value: 162.5, positive: true },
    { name: "Toxin", localizedName: "Toxin", value: 118.4, positive: true },
    { name: "Zoom", localizedName: "Zoom", value: -35.2, positive: false },
  ],
  rivenHasNegative: true,
  orderPlaced: true,
  platinum: 450,
};

const FOUNDRY_BP: SearchableItem = {
  name: "Volt Prime Blueprint",
  category: "Warframes",
  foundryState: "buildable",
  time: 90 * 60_000,
  buildPrice: 25_000,
  isPrime: true,
  vaulted: true,
};

const MARKET_ORDER: SearchableItem = {
  name: "Arcane Energize",
  category: "arcanes",
  inventoryGroup: "arcanes",
  orderType: "sell",
  orderVisible: true,
  isDirectSell: false,
  rank: 5,
  maxRank: 5,
  platinum: 600,
  tradable: true,
};

describe("searchQuery parser & helpers", () => {
  it("parses numeric comparisons and ranges safely", () => {
    expect(parseNumericComparison(">=10")).toEqual({ op: ">=", value: 10 });
    expect(parseNumericComparison("5..10")).toEqual({ op: "range", min: 5, max: 10 });
    expect(parseNumericComparison("10..5")).toEqual({ op: "range", min: 5, max: 10 });
    expect(parseNumericComparison("3")).toEqual({ op: "=", value: 3 });
    expect(matchesNumeric(7, { op: "range", min: 5, max: 10 })).toBe(true);
    expect(matchesNumeric(11, { op: "range", min: 5, max: 10 })).toBe(false);
    expect(matchesNumeric(null, { op: ">", value: 0 })).toBe(false);
  });

  it("handles boolean precedence, explicit AND, negation, quotes, and unknown colons", () => {
    expect(matchesSearch(RHINO_PRIME, "is:warframe (is:vaulted or is:subsumed)")).toBe(true);
    expect(matchesSearch(SERRATION, "is:mod and rank:>=8")).toBe(true);
    expect(matchesSearch(SERRATION, "is:mod & is:equipped")).toBe(true);
    expect(matchesSearch({ name: "Braton Vandal" }, "and")).toBe(true);
    expect(matchesSearch(SERRATION, "and")).toBe(false);
    expect(matchesSearch(RHINO_PRIME, "is:warframe -is:vaulted")).toBe(false);
    expect(matchesSearch(RHINO_PRIME, "is:warframe not is:vaulted")).toBe(false);
    expect(matchesSearch(SERRATION, 'on:"rhino prime"')).toBe(true);
    expect(matchesSearch(SERRATION, 'on:"volt prime"')).toBe(false);
    // Unknown key:value falls back to literal text instead of breaking.
    expect(hasStructuredSearchSyntax("foo:bar", SHARED_ITEM_SEARCH_ADAPTER.knownKeys)).toBe(false);
    expect(hasStructuredSearchSyntax("and", SHARED_ITEM_SEARCH_ADAPTER.knownKeys)).toBe(false);
    expect(
      hasStructuredSearchSyntax("is:mod and rank:>=8", SHARED_ITEM_SEARCH_ADAPTER.knownKeys),
    ).toBe(true);
    expect(hasStructuredSearchSyntax("is:mod", SHARED_ITEM_SEARCH_ADAPTER.knownKeys)).toBe(true);
  });

  it("stays resilient while the user is mid-query", () => {
    expect(matchesSearch(SERRATION, "or")).toBe(false);
    expect(matchesSearch({ name: "Orokin Cell" }, "or")).toBe(true);
    expect(matchesSearch(SERRATION, "not")).toBe(false);
    expect(matchesSearch(SERRATION, "is:")).toBe(true);
    expect(matchesSearch(SERRATION, "rank:>=")).toBe(true);
    expect(matchesSearch(SERRATION, "(is:mod")).toBe(true);
    expect(matchesSearch(SERRATION, "is:mod or")).toBe(true);
  });

  it("extracts non-negated plain text for Relic highlighting", () => {
    expect(extractPlainSearchText("is:owned vectis prime ba", RELIC_SEARCH_KNOWN_KEYS)).toBe(
      "vectis prime ba",
    );
    expect(extractPlainSearchText("tier:axi -fang reward:venka", RELIC_SEARCH_KNOWN_KEYS)).toBe(
      "venka",
    );
  });

  it("supports shorthand numeric syntax without a colon", () => {
    expect(matchesSearch(SERRATION, "rank>=8 plat<20")).toBe(true);
    expect(matchesSearch(SERRATION, "rank>8")).toBe(false);
    expect(compileSearchQuery("forma>=4", SHARED_ITEM_SEARCH_ADAPTER)(RHINO_PRIME)).toBe(true);
  });
});

describe("SHARED_ITEM_SEARCH_ADAPTER predicates", () => {
  it("filters mods by slot, rarity, polarity alias, set, source, place, rank, and equipped gear", () => {
    expect(matchesSearch(SERRATION, "is:mod is:equipped rank:8 is:duplicate")).toBe(true);
    expect(matchesSearch(SERRATION, "pol:v slot:primary rarity:uncommon place:earth")).toBe(true);
    expect(matchesSearch(SERRATION, "is:maxrank")).toBe(false);
    expect(matchesSearch(SYNTH_MOD, "is:maxrank set:synth source:bounty is:locked")).toBe(true);
    expect(matchesSearch(SYNTH_MOD, "safe:>0 -is:equipped")).toBe(true);
  });

  it("filters equipment by forma, archon shards, tauforged, prime, and vaulted", () => {
    expect(matchesSearch(RHINO_PRIME, "is:prime is:vaulted forma:>=3 has:forma")).toBe(true);
    expect(matchesSearch(RHINO_PRIME, "is:sharded is:tauforged shard:red shards:>=3")).toBe(true);
    expect(matchesSearch(RHINO_PRIME, "shard:azure")).toBe(false);
    expect(matchesSearch(RHINO_PRIME, "is:mastered -is:subsumed")).toBe(true);
  });

  it("filters rivens by type, rerolls, disposition, grade ordering, stat values, negative, and listing", () => {
    expect(
      matchesSearch(
        RIVEN,
        "type:rifle rerolls:>=10 dispo:>=1.2 grade:>=A attrgrade:great has:negative is:listed",
      ),
    ).toBe(true);
    expect(matchesSearch(RIVEN, 'stat:"critical chance" plat:>=400')).toBe(true);
    expect(matchesSearch(RIVEN, "stat:toxin:>=110")).toBe(true);
    expect(matchesSearch(RIVEN, "stat:toxin:<=100")).toBe(false);
    expect(matchesSearch(RIVEN, 'stat:"critical chance":>=150')).toBe(true);
    expect(matchesSearch(RIVEN, "stat:toxin>=110")).toBe(true);
    expect(matchesSearch(RIVEN, "stat:zoom:<=-30")).toBe(true);
    expect(matchesSearch(RIVEN, "grade:>=S")).toBe(false);
    expect(matchesSearch(RIVEN, "grade:A")).toBe(true);
  });

  it("filters foundry and market entries by build time, credits, order type, and visibility", () => {
    expect(matchesSearch(FOUNDRY_BP, "is:buildable time:<2h credits:<=25000")).toBe(true);
    expect(matchesSearch(FOUNDRY_BP, "time:<1h")).toBe(false);
    expect(matchesSearch(MARKET_ORDER, "is:sell is:visible is:auction is:maxrank")).toBe(true);
    expect(matchesSearch(MARKET_ORDER, "is:buy")).toBe(false);
  });

  it("filters weapon slots, WFCD weapon subtypes, companions, and exalted weapons accurately", () => {
    const braton: SearchableItem = {
      name: "Braton Prime",
      category: "primary",
      categoryLabel: "Primary",
      dbCategory: "Primary",
      itemType: "Rifle",
      productCategory: "LongGuns",
    };
    const mk1Bo: SearchableItem = {
      name: "Mk1-Bo",
      category: "melee",
      categoryLabel: "Melee",
      dbCategory: "Melee",
      itemType: "Rifle", // WFCD quirk on some melee entries
      productCategory: "Melee",
    };
    const boar: SearchableItem = {
      name: "Boar Prime",
      category: "primary",
      categoryLabel: "Primary",
      dbCategory: "Primary",
      itemType: "Shotgun",
      productCategory: "LongGuns",
    };
    const cernos: SearchableItem = {
      name: "Cernos Prime",
      category: "primary",
      categoryLabel: "Primary",
      itemType: "Bow",
      productCategory: "LongGuns",
    };
    const lanka: SearchableItem = {
      name: "Lanka",
      category: "primary",
      categoryLabel: "Primary",
      itemType: "Sniper",
      productCategory: "LongGuns",
    };
    const ogris: SearchableItem = {
      name: "Kuva Ogris",
      category: "primary",
      categoryLabel: "Primary",
      itemType: "Launcher",
      productCategory: "LongGuns",
    };
    const lex: SearchableItem = {
      name: "Lex Prime",
      category: "secondary",
      categoryLabel: "Secondary",
      itemType: "Pistol",
      productCategory: "Pistols",
    };
    const akbolto: SearchableItem = {
      name: "Akbolto Prime",
      category: "secondary",
      categoryLabel: "Secondary",
      itemType: "Dual Pistols",
      productCategory: "Pistols",
    };
    const despair: SearchableItem = {
      name: "Despair",
      category: "secondary",
      categoryLabel: "Secondary",
      itemType: "Throwing",
      productCategory: "Pistols",
    };
    const sirocco: SearchableItem = {
      name: "Sirocco",
      category: "amps",
      categoryLabel: "Amp",
      itemType: "Pistol", // WFCD quirk on Sirocco
      productCategory: "OperatorAmps",
    };
    const zaw: SearchableItem = {
      name: "Balla",
      category: "melee",
      categoryLabel: "Zaw",
      productCategory: "Melee",
    };
    const kitgun: SearchableItem = {
      name: "Catchmoon",
      category: "secondary",
      categoryLabel: "Kitgun",
      productCategory: "Pistols",
    };
    const archgun: SearchableItem = {
      name: "Mausolon",
      category: "archwing",
      categoryLabel: "Archwing",
      dbCategory: "Arch-Gun",
      itemType: "Arch-Gun",
      productCategory: "SpaceGuns",
    };
    const archmelee: SearchableItem = {
      name: "Veritux",
      category: "archwing",
      categoryLabel: "Archwing",
      dbCategory: "Arch-Melee",
      itemType: "Arch-Melee",
      productCategory: "SpaceMelee",
    };
    const kdrive: SearchableItem = {
      name: "Bad Baby",
      category: "misc",
      categoryLabel: "K-Drive",
    };
    const sentinel: SearchableItem = {
      name: "Carrier Prime",
      category: "companions",
      categoryLabel: "Companion",
      dbCategory: "Sentinels",
      itemType: "Sentinel",
      productCategory: "Sentinels",
    };
    const pet: SearchableItem = {
      name: "Smeeta Kavat",
      category: "companions",
      categoryLabel: "Companion",
      dbCategory: "Pets",
      itemType: "Pets",
      productCategory: "KubrowPets",
    };
    const exaltedFlag: SearchableItem = {
      name: "Exalted Blade",
      category: "melee",
      exalted: true,
    };
    const exaltedType: SearchableItem = {
      name: "Artemis Bow",
      category: "primary",
      itemType: "Exalted Weapon",
    };

    expect(matchesSearch(braton, "is:primary is:rifle")).toBe(true);
    expect(matchesSearch(RIVEN, "is:primary is:rifle")).toBe(true);
    expect(matchesSearch(mk1Bo, "is:melee")).toBe(true);
    expect(matchesSearch(mk1Bo, "is:rifle")).toBe(false);
    expect(matchesSearch(boar, "is:primary is:shotgun type:shotgun")).toBe(true);
    expect(matchesSearch(cernos, "is:primary is:bow")).toBe(true);
    expect(matchesSearch(lanka, "is:primary is:sniper")).toBe(true);
    expect(matchesSearch(ogris, "is:primary is:launcher")).toBe(true);
    expect(matchesSearch(lex, "is:secondary is:pistol")).toBe(true);
    expect(matchesSearch(akbolto, "is:secondary is:pistol is:dualpistols")).toBe(true);
    expect(matchesSearch(despair, "is:secondary is:throwing")).toBe(true);
    expect(matchesSearch(sirocco, "is:amp")).toBe(true);
    expect(matchesSearch(sirocco, "is:pistol")).toBe(false);
    expect(matchesSearch(kitgun, "is:secondary is:kitgun")).toBe(true);
    expect(matchesSearch(zaw, "is:melee is:zaw")).toBe(true);
    expect(matchesSearch(archgun, "is:archgun is:archwing")).toBe(true);
    expect(matchesSearch(archmelee, "is:archmelee is:archwing")).toBe(true);
    expect(matchesSearch(kdrive, "is:kdrive")).toBe(true);
    expect(matchesSearch(sentinel, "is:sentinel is:companion")).toBe(true);
    expect(matchesSearch(pet, "is:pet is:companion")).toBe(true);
    expect(matchesSearch(exaltedFlag, "is:exalted")).toBe(true);
    expect(matchesSearch(exaltedType, "is:exalted")).toBe(true);

    const afentisFlag: SearchableItem = {
      name: "Afentis",
      category: "primary",
      speargun: true,
    };
    const afentisFallback: SearchableItem = {
      name: "Afentis",
      internalName: "/Lotus/Weapons/Tenno/LongGuns/TnHopliteSpear/TnHopliteSpearGunWeapon",
      category: "primary",
      productCategory: "LongGuns",
    };
    const edun: SearchableItem = {
      name: "Edun",
      internalName: "/Lotus/Weapons/Tenno/Melee/Polearms/TnDuviriSpear",
      category: "melee",
      productCategory: "Melee",
    };
    const convectrix: SearchableItem = {
      name: "Convectrix",
      category: "primary",
      itemType: "Shotgun",
      beam: true,
    };
    const phantasma: SearchableItem = {
      name: "Phantasma",
      category: "primary",
      itemType: "Shotgun",
      beam: true,
    };
    const gazeKitgun: SearchableItem = {
      name: "Gaze",
      category: "secondary",
      categoryLabel: "Kitgun",
      modularParts: ["Gaze", "Haymaker", "Splat"],
    };
    const glaivePrime: SearchableItem = {
      name: "Glaive Prime",
      category: "melee",
      productCategory: "Melee",
      glaive: true,
    };
    const xorisFallback: SearchableItem = {
      name: "Xoris",
      internalName:
        "/Lotus/Weapons/Corpus/Melee/Glaive/CrpGhostCatcherGlaive/CrpGhostCatcherGlaive",
      category: "melee",
      productCategory: "Melee",
    };
    const wolfSledge: SearchableItem = {
      name: "Wolf Sledge",
      internalName: "/Lotus/Weapons/Tenno/Melee/Hammer/ThrowingHammer",
      category: "melee",
      productCategory: "Melee",
    };
    const deconstructor: SearchableItem = {
      name: "Deconstructor",
      internalName: "/Lotus/Types/Sentinels/SentinelWeapons/SentGlaiveWeapon",
      category: "companions",
      productCategory: "SentinelWeapons",
      keywords: ["sentinelweapons"],
    };
    const verglas: SearchableItem = {
      name: "Verglas",
      category: "companions",
      productCategory: "SentinelWeapons",
      keywords: ["sentinelweapons"],
    };
    const akaten: SearchableItem = {
      name: "Akaten",
      category: "companions",
      itemType: "Companion Weapon",
    };

    expect(matchesSearch(afentisFlag, "is:speargun")).toBe(true);
    expect(matchesSearch(afentisFallback, "is:speargun")).toBe(true);
    expect(matchesSearch(edun, "is:speargun")).toBe(false);
    expect(matchesSearch(convectrix, "is:beam")).toBe(true);
    expect(matchesSearch(phantasma, "is:beam")).toBe(true);
    expect(matchesSearch(gazeKitgun, "is:beam")).toBe(true);
    expect(matchesSearch(glaivePrime, "is:glaive")).toBe(true);
    expect(matchesSearch(xorisFallback, "is:glaive")).toBe(true);
    expect(matchesSearch(wolfSledge, "is:glaive")).toBe(false);
    expect(matchesSearch(deconstructor, "is:glaive")).toBe(false);
    expect(matchesSearch(verglas, "is:companionweapon")).toBe(true);
    expect(matchesSearch(akaten, "is:companionweapon")).toBe(true);
    expect(matchesSearch(deconstructor, "is:companionweapon")).toBe(true);
    expect(matchesSearch(sentinel, "is:companionweapon")).toBe(false);
  });
});

describe("Relics query matcher", () => {
  const group: RelicGroup = {
    key: "axi-a1",
    name: "Axi A1",
    tier: "Axi",
    code: "A1",
    vaulted: true,
    imageUrl: null,
    qualities: {
      intact: {
        uniqueName: "/Lotus/Types/Game/Projections/T4VoidProjectionA1",
        rewards: [
          {
            name: "Vectis Prime Barrel",
            urlName: "vectis_prime_barrel",
            rarity: "Rare",
            chance: 2,
            ducats: 100,
          },
        ],
      },
    },
  };

  const row = {
    group,
    name: "Axi A1",
    tier: "Axi",
    vaulted: true,
    ownedTotal: 3,
    plat: 24,
    goldPlat: 55,
    ducat: 45,
    neededCount: 1,
    ownedByQuality: { intact: 3 },
    hasNeededReward: true,
  };

  it("combines structured relic predicates with plain text reward search", () => {
    expect(createRelicSearchMatcher("tier:axi is:vaulted owned:>=2 ev:>=20")(row)).toBe(true);
    expect(createRelicSearchMatcher("gold:>=50 is:needed vectis ba")(row)).toBe(true);
    expect(createRelicSearchMatcher("tier:lith")(row)).toBe(false);
    expect(createRelicSearchMatcher("is:radiant")(row)).toBe(false);
  });
});

describe("SearchBox suggestions & token replacement", () => {
  it("suggests nearest commands while typing and replaces only the active token", () => {
    expect(getSearchQuerySuggestions("vectis", 6, "inventory")).toEqual([]);
    expect(getSearchQuerySuggestions("pl", 2, "inventory").some((s) => s.insert === "plat:")).toBe(
      true,
    );
    expect(
      getSearchQuerySuggestions("plat:", 5, "inventory").some((s) => s.insert === "plat:<="),
    ).toBe(true);
    const flags = getSearchQuerySuggestions("is:eq", 5, "inventory");
    expect(flags.some((s) => s.insert === "is:equipped")).toBe(true);
    expect(
      getSearchQuerySuggestions("stat:to", 7, "rivens").some((s) => s.insert === "stat:toxin"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("stat:toxin:", 11, "rivens").some(
        (s) => s.insert === "stat:toxin:>=",
      ),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("tier:a", 6, "relics").some((s) => s.insert === "tier:axi"),
    ).toBe(true);
    const priSuggestions = getSearchQuerySuggestions("is:pri", 6, "inventory").map((s) => s.insert);
    expect(priSuggestions).toContain("is:primary");
    expect(priSuggestions).toContain("is:prime");
    expect(
      getSearchQuerySuggestions("is:sec", 6, "inventory").some((s) => s.insert === "is:secondary"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:rif", 6, "inventory").some((s) => s.insert === "is:rifle"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:sho", 6, "inventory").some((s) => s.insert === "is:shotgun"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:exa", 6, "inventory").some((s) => s.insert === "is:exalted"),
    ).toBe(false);
    expect(
      getSearchQuerySuggestions("is:spe", 6, "inventory").some((s) => s.insert === "is:speargun"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:bea", 6, "inventory").some((s) => s.insert === "is:beam"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:gla", 6, "inventory").some((s) => s.insert === "is:glaive"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:comp", 7, "inventory").some(
        (s) => s.insert === "is:companionweapon",
      ),
    ).toBe(true);
    const archSuggestions = getSearchQuerySuggestions("is:arch", 7, "inventory").map(
      (s) => s.insert,
    );
    expect(archSuggestions).toContain("is:archwing");
    expect(archSuggestions).toContain("is:archgun");
    expect(archSuggestions).toContain("is:archmelee");
    expect(
      getSearchQuerySuggestions("is:bow", 6, "inventory").some((s) => s.insert === "is:bow"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:sni", 6, "inventory").some((s) => s.insert === "is:sniper"),
    ).toBe(true);
    expect(
      getSearchQuerySuggestions("is:pis", 6, "inventory").some((s) => s.insert === "is:pistol"),
    ).toBe(true);
    expect(replaceTokenAtCursor("is:mod is:eq", 12, "is:equipped")).toEqual({
      value: "is:mod is:equipped ",
      cursor: 19,
    });
    expect(replaceTokenAtCursor("is:mod -is:eq", 13, "is:equipped")).toEqual({
      value: "is:mod -is:equipped ",
      cursor: 20,
    });
    expect(replaceTokenAtCursor("plat:", 5, "plat:<=")).toEqual({
      value: "plat:<=",
      cursor: 7,
    });
    expect(replaceTokenAtCursor("pl", 2, "plat:")).toEqual({
      value: "plat:",
      cursor: 5,
    });
  });
});
