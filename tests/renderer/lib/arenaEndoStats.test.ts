import { describe, expect, it } from "vitest";

import type { ArenaEndoRunRecord } from "../../../config/shared/arenaEndoTypes.js";
import {
  arenaEndoBenchmark,
  arenaEndoBucketKey,
  arenaEndoFilterRuns,
  arenaEndoStratTag,
  arenaEndoSummaryStats,
  detectCreditCacheDrop,
  estimateHostExpectedEndo,
} from "../../../src/lib/arenaEndoStats.js";

function makeRun(id: string, overrides: Partial<ArenaEndoRunRecord> = {}): ArenaEndoRunRecord {
  return {
    id,
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    durationSec: 60,
    role: "HOST",
    node: "SolNode183_Hard",
    t0: 100,
    outcome: "SUCCEEDED",
    mode: "REIN",
    boosterDetectedLocal: true,
    firstEndoIconSec: 12,
    deaths: [],
    logFile: `${id}.log.gz`,
    logSizeBytes: 1024,
    endReason: "completed",
    source: "live",
    spawns: {
      waves: [],
      totalChamps: 32,
      zuraCount: 3,
      subSpawns: { hyekkas: 0, drones: 0, decoys: 0, turrets: 0 },
      prekillCandidate: false,
      minBuggedKills: 0,
      highAddBugRisk: false,
    },
    loadoutAudit: {
      despoilCount: 1,
      pilferingDome: true,
      hasPrismaSkana: true,
      hasAkariusRipkas: false,
      hasReave: false,
      glaxionViralOnly: false,
      warnings: [],
    },
    ...overrides,
  };
}

describe("arenaEndoStats", () => {
  it("computes strat tags and bucket keys", () => {
    expect(arenaEndoStratTag(makeRun("1"))).toBe("Prisma Skana");
    expect(
      arenaEndoStratTag(
        makeRun("2", {
          loadoutAudit: {
            ...makeRun("1").loadoutAudit!,
            hasReave: true,
          },
        }),
      ),
    ).toBe("Reave Khora");
    expect(
      arenaEndoStratTag(
        makeRun("3", {
          loadoutAudit: {
            ...makeRun("1").loadoutAudit!,
            hasPrismaSkana: false,
            hasAkariusRipkas: true,
          },
        }),
      ),
    ).toBe("Akarius + Ripkas");
    expect(arenaEndoStratTag(makeRun("4", { endoStyle: "Ripkas Duo" }))).toBe("Ripkas Duo");
    const { loadoutAudit: _droppedAudit, ...plainRun } = makeRun("5");
    void _droppedAudit;
    expect(arenaEndoStratTag(plainRun)).toBe("");
    expect(arenaEndoBucketKey(makeRun("1"))).toBe("REIN|32|3|prisma skana");
    expect(arenaEndoBucketKey(makeRun("5", { endoStyle: "Reave Khora" }))).toBe(
      "REIN|32|3|reave khora",
    );
    expect(arenaEndoBucketKey(plainRun)).toBe("REIN|32|3|default");
  });

  it("benchmarks completed runs against rolling median in the same bucket", () => {
    const r1 = makeRun("1", { ocr: { endoTotal: 3000 } });
    const r2 = makeRun("2", { ocr: { endoTotal: 3500 } });
    const r3 = makeRun("3", { ocr: { endoTotal: 4200 } });
    const otherBucket = makeRun("4", {
      mode: "NON_REIN",
      ocr: { endoTotal: 9000 },
    });

    const bench = arenaEndoBenchmark(r3, [r1, r2, r3, otherBucket]);
    expect(bench).toEqual({
      bucketKey: "REIN|32|3|prisma skana",
      sampleSize: 3,
      medianEndo: 3500,
      deltaPct: 20,
      percentile: 100,
    });
  });

  it("filters runs and summarizes completed metrics", () => {
    const r1 = makeRun("1", {
      durationSec: 60,
      ocr: { endoTotal: 3000, modifier: "TE" },
      tags: ["SquadA"],
    });
    const r2 = makeRun("2", {
      durationSec: 120,
      mode: "NON_REIN",
      ocr: { endoTotal: 2000, modifier: "RAD" },
    });
    const r3 = makeRun("3", { outcome: "ABORTED", role: "CLIENT", mode: "UNKNOWN" });
    const r4 = makeRun("4", { outcome: "SUCCEEDED", role: "HOST", mode: "REIN" });

    expect(
      arenaEndoFilterRuns([r1, r2, r3], {
        role: "HOST",
        outcome: "SUCCEEDED",
        modifier: "TE",
        tag: "squada",
        showDuplicates: false,
      }),
    ).toEqual([r1]);

    expect(
      arenaEndoFilterRuns([r1, r2, r3, r4], {
        role: "all",
        outcome: "all",
        modifier: "REIN",
        tag: "",
        showDuplicates: false,
      }),
    ).toEqual([r4]);

    expect(arenaEndoSummaryStats([r1, r2, r3])).toEqual({
      totalRuns: 3,
      completedRuns: 2,
      reinRuns: 1,
      nonReinRuns: 1,
      avgDurationSec: 90,
      avgEndo: 2500,
      avgEndoPerMin: 2000,
    });
  });

  it("detects 5,000 Credits Cache drop from SP Vodyanoi MISSION_REWARD_CREDITS", () => {
    expect(detectCreditCacheDrop(9400)).toBe(false);
    expect(detectCreditCacheDrop(11750)).toBe(false);
    expect(detectCreditCacheDrop(18800)).toBe(false);
    expect(detectCreditCacheDrop(23500)).toBe(false);
    expect(detectCreditCacheDrop(14400)).toBe(true);
    expect(detectCreditCacheDrop(18000)).toBe(true);
    expect(detectCreditCacheDrop(28800)).toBe(true);
    expect(detectCreditCacheDrop(36000)).toBe(true);
    expect(detectCreditCacheDrop(23800)).toBe(true);
    expect(detectCreditCacheDrop(47600)).toBe(true);
    expect(detectCreditCacheDrop(37600)).toBe(false);
    expect(detectCreditCacheDrop(undefined)).toBeNull();
    expect(detectCreditCacheDrop(0)).toBeNull();
  });

  it("estimates expected endo using R/D/Z formula, Reave, and conditional mission reward EV", () => {
    expect(estimateHostExpectedEndo(makeRun("client", { role: "CLIENT" }))).toBeNull();
    expect(estimateHostExpectedEndo(makeRun("aborted", { outcome: "ABORTED" }))).toBeNull();

    const makeWave = (index: number, archetypes: string[]) => ({
      index,
      startSec: index * 10,
      champCount: archetypes.length,
      archetypes,
      estDeathSec: null,
      ttkSec: null,
    });

    const noReaveSkana = {
      ...makeRun("audit").loadoutAudit!,
      despoilCount: 1,
      pilferingDome: true,
      hasReave: false,
      khoraHasRipkas: false,
      hasPrismaSkana: true,
    };
    const noReaveRipkas = {
      ...noReaveSkana,
      khoraHasRipkas: true,
      hasPrismaSkana: false,
    };
    const withReave = {
      ...noReaveRipkas,
      hasReave: true,
    };

    // 25 normal kills (20+5), no credits logged -> EV = 55: 0.8 * (25 * 57.236 * 2.73) + 55 = 3180.09 -> 3180
    const nonRein25 = makeRun("25", {
      mode: "NON_REIN",
      boosterDetectedLocal: true,
      spawns: { ...makeRun("25").spawns!, totalChamps: 25, zuraCount: 0, waves: [] },
      loadoutAudit: noReaveSkana,
    });
    expect(estimateHostExpectedEndo(nonRein25)).toEqual({
      expected: 3180,
      low: Math.round(3180 * 0.85),
      high: Math.round(3180 * 1.15),
      effectiveKills: 25,
      dhurnamKills: 0,
      zuraKills: 0,
      missionRewardEndo: 55,
      creditCacheDropped: null,
      deltaPct: null,
    });

    // 29 normal kills (24+5), cache dropped (14,400) -> EV = 0: 0.8 * (29 * 57.236 * 2.73) = 3625.10 -> 3625
    const nonRein29 = makeRun("29", {
      mode: "NON_REIN",
      boosterDetectedLocal: true,
      missionRewardCredits: 14400,
      spawns: { ...makeRun("29").spawns!, totalChamps: 29, zuraCount: 0, waves: [] },
      loadoutAudit: noReaveSkana,
    });
    expect(estimateHostExpectedEndo(nonRein29)).toMatchObject({
      expected: 3625,
      missionRewardEndo: 0,
      creditCacheDropped: true,
    });

    // 32 normal kills (24+8 REIN), no cache (9,400) -> EV = 224.49: 4000.11 + 224.49 = 4224.60 -> 4225
    const rein32 = makeRun("32", {
      mode: "REIN",
      boosterDetectedLocal: true,
      missionRewardCredits: 9400,
      spawns: { ...makeRun("32").spawns!, totalChamps: 32, zuraCount: 0, waves: [] },
      loadoutAudit: noReaveSkana,
      ocr: { endoTotal: 4648 },
    });
    expect(estimateHostExpectedEndo(rein32)).toEqual({
      expected: 4225,
      low: Math.round(4225 * 0.85),
      high: Math.round(4225 * 1.15),
      effectiveKills: 32,
      dhurnamKills: 0,
      zuraKills: 0,
      missionRewardEndo: 224.49,
      creditCacheDropped: false,
      deltaPct: 10,
    });

    // 25 kills with D=5, Z=3, R=17, cache dropped (28,800) -> no Reave (Skana === Ripkas): 2749; with Reave: 2823
    const dzSpawns = {
      ...makeRun("dz").spawns!,
      totalChamps: 25,
      zuraCount: 3,
      waves: [
        makeWave(1, ["Dhurnam", "Zura", "Nok", "Gorth", "Reth"]),
        makeWave(2, ["Dhurnam", "Dhurnam", "Dhurnam", "Dhurnam", "Zura", "Zura"]),
      ],
    };
    const dzSkana = estimateHostExpectedEndo(
      makeRun("dz-skana", {
        mode: "NON_REIN",
        boosterDetectedLocal: true,
        missionRewardCredits: 28800,
        spawns: dzSpawns,
        loadoutAudit: noReaveSkana,
      }),
    );
    const dzRipkas = estimateHostExpectedEndo(
      makeRun("dz-ripkas", {
        mode: "NON_REIN",
        boosterDetectedLocal: true,
        missionRewardCredits: 28800,
        spawns: dzSpawns,
        loadoutAudit: noReaveRipkas,
      }),
    );
    const dzReave = estimateHostExpectedEndo(
      makeRun("dz-reave", {
        mode: "NON_REIN",
        boosterDetectedLocal: true,
        missionRewardCredits: 28800,
        spawns: dzSpawns,
        loadoutAudit: withReave,
      }),
    );
    expect(dzSkana).toMatchObject({
      expected: 2749,
      effectiveKills: 25,
      dhurnamKills: 5,
      zuraKills: 3,
      missionRewardEndo: 0,
      creditCacheDropped: true,
    });
    expect(dzRipkas?.expected).toBe(2749);
    expect(dzReave).toMatchObject({
      expected: 2823,
      effectiveKills: 25,
      dhurnamKills: 5,
      zuraKills: 3,
    });

    // 32 REIN kills with D=4, Z=2, R=26, no Reave, no cache (18,800): 3709.05 + 224.49 = 3933.54 -> 3934
    const reinDz = estimateHostExpectedEndo(
      makeRun("rein-dz", {
        mode: "REIN",
        boosterDetectedLocal: true,
        missionRewardCredits: 18800,
        spawns: {
          ...makeRun("rein-dz").spawns!,
          totalChamps: 32,
          zuraCount: 2,
          waves: [
            makeWave(1, [
              "Dhurnam",
              "Dhurnam",
              "Dhurnam",
              "Dhurnam",
              "Zura",
              "Zura",
              "Nok",
              "Reth",
            ]),
          ],
        },
        loadoutAudit: noReaveSkana,
      }),
    );
    expect(reinDz).toMatchObject({
      expected: 3934,
      effectiveKills: 32,
      dhurnamKills: 4,
      zuraKills: 2,
      missionRewardEndo: 224.49,
      creditCacheDropped: false,
    });

    // Add-bugged 22 normal kills, no booster (0.4), no credits logged (EV=55): 1375.04 + 55 = 1430
    const base = makeRun("base", {
      boosterDetectedLocal: false,
      spawns: {
        ...makeRun("base").spawns!,
        totalChamps: 22,
        zuraCount: 0,
        minBuggedKills: 3,
        waves: [],
      },
      loadoutAudit: noReaveSkana,
    });
    expect(estimateHostExpectedEndo(base)).toMatchObject({
      expected: 1430,
      effectiveKills: 22,
      dhurnamKills: 0,
      zuraKills: 0,
      missionRewardEndo: 55,
      creditCacheDropped: null,
    });

    // Falls back to spawns.dhurnamCount when waves array is empty
    const dhurnamFallback = makeRun("dhurnam-fallback", {
      mode: "NON_REIN",
      boosterDetectedLocal: true,
      missionRewardCredits: 14400,
      spawns: {
        ...makeRun("dhurnam-fallback").spawns!,
        totalChamps: 25,
        zuraCount: 0,
        dhurnamCount: 2,
        waves: [],
      },
      loadoutAudit: noReaveSkana,
    });
    expect(estimateHostExpectedEndo(dhurnamFallback)).toMatchObject({
      effectiveKills: 25,
      dhurnamKills: 2,
      zuraKills: 0,
      missionRewardEndo: 0,
      creditCacheDropped: true,
    });
  });
});
