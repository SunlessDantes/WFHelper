import { describe, expect, it } from "vitest";

import type { BaroHistory } from "../../../config/shared/baroHistory.js";
import { BARO_HISTORY_SEED } from "../../../src/data/baroHistorySeed.js";
import {
  analyzeBaroMods,
  filterAndSortBaroMods,
  isBaroMod,
} from "../../../src/lib/stats/baroModsAnalysis.js";
import type { RawInventoryData } from "../../../src/types/inventory.js";
import type { ItemDbLookup } from "../../../src/types/ipc.js";

const DAY_MS = 86_400_000;
const BASE_MS = Date.UTC(2025, 0, 10, 14, 0, 0);

function dayMs(offsetDays: number): number {
  return BASE_MS + offsetDays * DAY_MS;
}

function makeHistory(entries: Array<{ offsetDays: number; items: string[] }>): BaroHistory {
  const visits = entries.map((entry, idx) => ({
    id: `v${idx}`,
    activation: dayMs(entry.offsetDays),
    expiry: dayMs(entry.offsetDays) + 2 * DAY_MS,
    node: "MercuryHUB",
    items: entry.items.map((uniqueName) => ({
      uniqueName,
      ducats: 300,
      credits: 150_000,
    })),
  }));
  return {
    version: 1,
    updatedAt: dayMs(entries[entries.length - 1]?.offsetDays ?? 0),
    coverageStart: dayMs(entries[0]?.offsetDays ?? 0),
    visits,
    lastSeen: [],
  };
}

const SAMPLE_DB: ItemDbLookup = {
  "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert": {
    name: "Primed Pressure Point",
    category: "Mod",
    imageUrl: "https://example.com/ppp.png",
  },
  "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponFireDamageModExpert": {
    name: "Primed Cryo Rounds",
    category: "Mod",
  },
  "/Lotus/Upgrades/Mods/Pistol/Expert/WeaponCritModExpert": {
    name: "Primed Pistol Gambit",
    category: "Mod",
  },
  "/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunModExpert": {
    name: "Primed Point Blank",
    category: "Mod",
  },
  "/Lotus/Types/Sentinels/SentinelPrecepts/PrimedRegen": {
    name: "Primed Regen",
    category: "Mod",
  },
  "/Lotus/Upgrades/Mods/Rifle/DualStat/SingleVisitMod": {
    name: "Rare Baro Mod",
    category: "Mod",
  },
  "/Lotus/Upgrades/Mods/Rifle/DualStat/TwoVisitMod": {
    name: "Pair Visit Mod",
    category: "Mod",
  },
  "/Lotus/Weapons/VoidTrader/PrismaSkana": {
    name: "Prisma Skana",
    category: "Melee",
  },
};

describe("isBaroMod", () => {
  it("includes standard, precept, peculiar, and category-tagged mods only", () => {
    expect(isBaroMod("/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert", {})).toBe(
      true,
    );
    expect(isBaroMod("/Lotus/Types/Sentinels/SentinelPrecepts/PrimedRegen", {})).toBe(true);
    expect(isBaroMod("/Lotus/Upgrades/CosmeticEnhancers/Peculiars/EvilSpiritMod", {})).toBe(true);
    expect(isBaroMod("/Lotus/Custom/Item", { "/Lotus/Custom/Item": { category: "Mod" } })).toBe(
      true,
    );
    expect(isBaroMod("/Lotus/Weapons/VoidTrader/PrismaSkana", SAMPLE_DB)).toBe(false);
    expect(isBaroMod("/Lotus/Upgrades/Skins/VoidTrader/SomeSkin", {})).toBe(false);
    expect(isBaroMod("/Lotus/Types/Game/Projections/T3VoidProjection", {})).toBe(false);
    expect(isBaroMod("/Lotus/Types/Boosters/AffinityBooster", {})).toBe(false);
    expect(isBaroMod("/Lotus/Types/Items/ShipDecos/SomeDeco", {})).toBe(false);
  });
});

describe("analyzeBaroMods", () => {
  it("detects consistent, moderate, irregular, singleGap, and insufficient patterns robustly", () => {
    const ppp = "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert";
    const cryo = "/Lotus/Upgrades/Mods/Rifle/Expert/WeaponFireDamageModExpert";
    const gambit = "/Lotus/Upgrades/Mods/Pistol/Expert/WeaponCritModExpert";
    const single = "/Lotus/Upgrades/Mods/Rifle/DualStat/SingleVisitMod";
    const pair = "/Lotus/Upgrades/Mods/Rifle/DualStat/TwoVisitMod";
    const weapon = "/Lotus/Weapons/VoidTrader/PrismaSkana";

    // Consistent despite a 7-day special event outlier: gaps [126, 126, 126, 7, 147] -> median 126, MAD 0
    // Moderate under recency weighting: cryo gaps [84, 140, 140, 112] -> weighted median 112, weighted MAD 28 (0.25)
    const history = makeHistory([
      { offsetDays: 0, items: [ppp, cryo, gambit, single, pair, weapon] },
      { offsetDays: 56, items: [gambit] },
      { offsetDays: 84, items: [cryo] },
      { offsetDays: 126, items: [ppp, pair] },
      { offsetDays: 224, items: [cryo] },
      { offsetDays: 252, items: [ppp] },
      { offsetDays: 364, items: [cryo] },
      { offsetDays: 378, items: [ppp] },
      { offsetDays: 385, items: [ppp] },
      { offsetDays: 450, items: [gambit] },
      { offsetDays: 476, items: [cryo] },
      { offsetDays: 532, items: [ppp] },
      { offsetDays: 602, items: [gambit] },
    ]);

    const inventory = {
      RawUpgrades: [{ ItemType: ppp, ItemCount: 2 }],
      Upgrades: [{ ItemType: ppp }],
    } as unknown as RawInventoryData;

    // Now is 108 days after day 532 -> 18 days before day 658 (ppp dueSoon!)
    const nowMs = dayMs(640);
    const result = analyzeBaroMods(history, null, inventory, SAMPLE_DB, nowMs);

    expect(result.rows.some((r) => r.uniqueName === weapon)).toBe(false);

    const pppRow = result.rows.find((r) => r.uniqueName === ppp)!;
    expect(pppRow.medianDays).toBe(126);
    expect(pppRow.madDays).toBe(0);
    expect(pppRow.pattern).toBe("consistent");
    expect(pppRow.status).toBe("dueSoon");
    expect(pppRow.daysUntilNext).toBe(18);
    expect(pppRow.ownedCount).toBe(3);

    const cryoRow = result.rows.find((r) => r.uniqueName === cryo)!;
    expect(cryoRow.medianDays).toBe(112);
    expect(cryoRow.pattern).toBe("moderate");
    expect(cryoRow.status).toBe("overdue");

    const gambitRow = result.rows.find((r) => r.uniqueName === gambit)!;
    expect(gambitRow.pattern).toBe("irregular");

    const pairRow = result.rows.find((r) => r.uniqueName === pair)!;
    expect(pairRow.pattern).toBe("singleGap");

    const singleRow = result.rows.find((r) => r.uniqueName === single)!;
    expect(singleRow.pattern).toBe("insufficient");
    expect(singleRow.status).toBe("unknown");

    expect(result.consistentCount).toBe(1);
    expect(result.moderateCount).toBe(1);
    expect(result.irregularCount).toBe(1);
    expect(result.ownedSellSoonCount).toBe(1);
  });

  it("weights recent intervals more heavily when a mod's cadence drifts longer", () => {
    const ppp = "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert";
    // Gaps: [98, 98, 168, 168] -> unweighted median is 133, recency-weighted median (0.85) is 168
    const history = makeHistory([
      { offsetDays: 0, items: [ppp] },
      { offsetDays: 98, items: [ppp] },
      { offsetDays: 196, items: [ppp] },
      { offsetDays: 364, items: [ppp] },
      { offsetDays: 532, items: [ppp] },
    ]);
    const result = analyzeBaroMods(history, null, null, SAMPLE_DB, dayMs(600));
    const row = result.rows.find((r) => r.uniqueName === ppp)!;
    expect(row.medianDays).toBe(168);
    expect(row.daysUntilNext).toBe(100);
    expect(row.status).toBe("lowRisk");
  });

  it("analyzes the real Baro history seed with only mods included", () => {
    const result = analyzeBaroMods(
      BARO_HISTORY_SEED,
      null,
      null,
      SAMPLE_DB,
      Date.UTC(2026, 11, 21),
    );
    expect(result.visitCount).toBeGreaterThanOrEqual(100);
    expect(result.rows.length).toBeGreaterThan(70);
    expect(result.consistentCount).toBeGreaterThan(0);
    expect(result.moderateCount).toBeGreaterThan(0);
    expect(result.irregularCount).toBeGreaterThan(0);
    expect(result.rows.every((row) => isBaroMod(row.uniqueName, SAMPLE_DB))).toBe(true);
  });

  it("marks mods in the active Baro visit as availableNow", () => {
    const ppp = "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert";
    const history = makeHistory([
      { offsetDays: 0, items: [ppp] },
      { offsetDays: 126, items: [ppp] },
    ]);
    const nowMs = dayMs(252) + 3_600_000;
    const current = {
      activation: new Date(dayMs(252)).toISOString(),
      expiry: new Date(dayMs(254)).toISOString(),
      inventory: [
        { uniqueName: ppp, item: "Primed Pressure Point", ducats: 385, credits: 300_000 },
      ],
    };

    const result = analyzeBaroMods(history, current, null, SAMPLE_DB, nowMs);
    const row = result.rows[0];
    expect(row.status).toBe("availableNow");
    expect(row.appearances).toBe(3);
    expect(row.ducats).toBe(385);
  });
});

describe("filterAndSortBaroMods", () => {
  it("filters by urgency, ownership, primed status, and query, and sorts by urgency", () => {
    const ppp = "/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert";
    const regen = "/Lotus/Types/Sentinels/SentinelPrecepts/PrimedRegen";
    const single = "/Lotus/Upgrades/Mods/Rifle/DualStat/SingleVisitMod";
    const history = makeHistory([
      { offsetDays: 0, items: [ppp, regen, single] },
      { offsetDays: 100, items: [ppp, regen] },
      { offsetDays: 200, items: [ppp] },
    ]);
    const inventory = {
      RawUpgrades: [{ ItemType: regen, ItemCount: 1 }],
    } as unknown as RawInventoryData;

    const { rows } = analyzeBaroMods(history, null, inventory, SAMPLE_DB, dayMs(280));
    const ordered = filterAndSortBaroMods(rows, {
      query: "",
      pattern: "all",
      status: "all",
      ownedOnly: false,
      primedOnly: false,
      sortBy: "urgency",
      sortDir: "asc",
    });
    expect(ordered.map((r) => r.uniqueName)).toEqual([regen, ppp, single]);

    expect(
      filterAndSortBaroMods(rows, {
        query: "pressure",
        pattern: "all",
        status: "sellSoon",
        ownedOnly: false,
        primedOnly: true,
        sortBy: "urgency",
        sortDir: "asc",
      }).map((r) => r.uniqueName),
    ).toEqual([ppp]);

    expect(
      filterAndSortBaroMods(rows, {
        query: "",
        pattern: "all",
        status: "all",
        ownedOnly: true,
        primedOnly: false,
        sortBy: "urgency",
        sortDir: "asc",
      }).map((r) => r.uniqueName),
    ).toEqual([regen]);
  });
});
