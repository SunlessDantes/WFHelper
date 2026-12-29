import { describe, expect, it } from "vitest";

import { createArenaEndoParser } from "../../services/arenaEndoParser";

function feedAll(lines: string[]) {
  const parser = createArenaEndoParser();
  const runs = [];
  for (const line of lines) {
    const ev = parser.feedLine(line);
    if (ev?.type === "run-end") {
      runs.push({ reason: ev.reason, parsed: parser.finalize() });
      // Mirror eeLogSegmentImporter/runTracker: re-feed boundary SetLevel line if it starts a new run.
      if (ev.reason === "new-run") parser.feedLine(line);
    }
  }
  if (parser.isRunActive()) {
    runs.push({ reason: "eof", parsed: parser.finalize() });
  }
  return runs;
}

describe("createArenaEndoParser", () => {
  it("parses a HOST REIN run with loadout audit, waves, sub-spawns, primer bursts, and death", () => {
    const champ = (ts: number, cls: string, id: number, monitored = 0) =>
      `${ts.toFixed(3)} AI [Info]: OnAgentCreated /Npc/${cls}${id} Live 1 Spawned 1 Ticking 1 Paused 0 IgnoredTicking 0 MonitoredTicking ${monitored}`;

    const lines = [
      '323.803 Net [Info]: Set squad mission: {"difficulty":1,"name":"SolNode183_Hard"}',
      "328.892 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "328.892 Game [Info]: Server::LoadClient: Context objects:",
      "328.892 Game [Info]: /Lotus/Powersuits/Necro/NekrosPrime",
      "328.892 Game [Info]: /Lotus/Powersuits/Necro/SearchTheDeadAugmentCard",
      "328.892 Game [Info]: /Lotus/Upgrades/CosmeticEnhancers/Defensive/HealthRegenOnDamage",
      "328.892 Game [Info]: /Lotus/Powersuits/Khora/KhoraPrime",
      "328.892 Game [Info]: /Lotus/Powersuits/Khora/KhoraCageAugmentCard",
      "328.892 Game [Info]: /Lotus/Weapons/VoidTrader/PrismaSkana",
      "328.892 Game [Info]: /Lotus/Weapons/Corpus/LongGuns/CrpFreezeRay/Vandal/CrpFreezeRayVandalRifle",
      "328.892 Game [Info]: /Lotus/Upgrades/CosmeticEnhancers/Offensive/LongGunSpeedOnCrit",
      "332.695 Game [Info]: BenchPress\uE000 loadout loader finished.",
      "332.760 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "339.000 Game [Info]: OnStateStarted, mission type=MT_ARENA",
      "340.220 Script [Info]: PveDeathMatch.lua: ScopeDebug: Show from PveDeathMatch",
      "340.500 Script [Info]: Notifications.lua: Notifications: Found unknown booster type: /Lotus/Types/Boosters/ModDropChanceBooster",
      // Wave 1: 8 champs (REIN)
      champ(341.0, "NightmareGrineerChampionBeastmasterAgent", 1),
      champ(341.1, "NightmareGrineerChampionChargerAgent", 2),
      champ(341.2, "NightmareGrineerChampionEngineerAgent", 3),
      champ(341.3, "NightmareGrineerChampionGruntAgent", 4),
      champ(341.4, "NightmareGrineerChampionHealerAgent", 5),
      champ(341.5, "NightmareGrineerChampionHeavyAgent", 6),
      champ(341.6, "NightmareGrineerChampionJetpackAgent", 7),
      champ(341.7, "NightmareGrineerChampionSniperAgent", 8),
      // Sub-spawns
      "342.000 AI [Info]: OnAgentCreated /Npc/CombatCatbrowAgent9 Live 1 Spawned 1 Ignored Ticking 1 Paused 0 IgnoredTicking 1 MonitoredTicking 0",
      "342.100 AI [Info]: OnAgentCreated /Npc/GruntDroneAgent10 Live 1 Spawned 1 Ignored Ticking 1 Paused 0 IgnoredTicking 1 MonitoredTicking 0",
      "342.200 AI [Info]: OnAgentCreated /Npc/GrineerChampionSniperDecoyAgent11 Live 1 Spawned 1 Ignored Ticking 1 Paused 0 IgnoredTicking 1 MonitoredTicking 0",
      "342.300 AI [Info]: OnAgentCreated /Npc/EngineerRollerAutoTurret12 Live 1 Spawned 1 Ticking 1 Paused 0 IgnoredTicking 0 MonitoredTicking 1",
      // Negative dmg primer burst
      "343.000 Game [Warning]: Negative dmg dealt to 50000 - -10, damage amount=-10.0",
      "343.100 Game [Warning]: Negative dmg dealt to 40000 - -20, damage amount=-20.0",
      "343.200 Game [Warning]: Negative dmg dealt to 30000 - -20, damage amount=-20.0",
      // Endo icon
      "344.000 Sys [Info]: ResourceLoader 0x1 (/Lotus/Interface/Icons/StoreIcons/Currency/EndoIconRenderLarge.png) Found 1 items to load (0ms)",
      // Wave 2: 5 champs
      champ(355.0, "NightmareGrineerChampionTankAgent", 13),
      champ(355.1, "NightmareGrineerChampionGruntAgent", 14),
      champ(355.2, "NightmareGrineerChampionHeavyAgent", 15),
      champ(355.3, "NightmareGrineerChampionChargerAgent", 16),
      champ(355.4, "NightmareGrineerChampionHealerAgent", 17),
      // Death with level prefix (HOST)
      "356.000 Game [Info]: BenchPress\uE000 was killed by 550 / 900 damage from a level 185 Executioner Gorth using a TankRocketLauncher",
      "365.150 Script [Info]: PveDeathMatch.lua: round over.",
      "370.000 Script [Info]: EndOfMatch.lua: Initialize",
      "370.001 Script [Info]: EndOfMatch.lua: Mission Succeeded",
      "375.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];

    const [entry] = feedAll(lines);
    expect(entry.reason).toBe("completed");
    const run = entry.parsed!;
    expect(run.confirmed).toBe(true);
    expect(run.role).toBe("HOST");
    expect(run.mode).toBe("REIN");
    expect(run.outcome).toBe("SUCCEEDED");
    expect(run.boosterDetectedLocal).toBe(true);
    expect(run.durationSec).toBeCloseTo(370.001 - 339.0, 2);
    expect(run.firstEndoIconSec).toBeCloseTo(344.0 - 339.0, 2);
    expect(run.players).toEqual(["BenchPress"]);
    expect(run.loadoutAudit).toEqual({
      despoilCount: 1,
      pilferingDome: true,
      hasPrismaSkana: true,
      hasAkariusRipkas: false,
      hasReave: false,
      glaxionViralOnly: true,
      frameWeapons: {
        prismaSkana: "Khora Prime",
      },
      frameMelees: {
        khora: "Prisma Skana",
      },
      warnings: [],
    });
    expect(run.spawns?.totalChamps).toBe(13);
    expect(run.spawns?.zuraCount).toBe(1);
    expect(run.spawns?.dhurnamCount).toBe(2);
    expect(run.spawns?.minBuggedKills).toBe(12);
    expect(run.spawns?.waves).toHaveLength(2);
    expect(run.spawns?.waves[0].ttkSec).toBeCloseTo(6.0, 2);
    expect(run.spawns?.waves[0].trueTtkSec).toBeCloseTo(4.0, 2);
    expect(run.spawns?.waves[0].killSpreadSec).toBeCloseTo(0.4, 3);
    expect(run.spawns?.waves[1].ttkSec).toBeCloseTo(10.0, 2);
    expect(run.spawns?.waves[1].trueTtkSec).toBeNull();
    expect(run.spawns?.waves[1].killSpreadSec).toBeNull();
    expect(run.spawns?.subSpawns).toEqual({ hyekkas: 1, drones: 1, decoys: 1, turrets: 1 });
    expect(run.primerTelemetry).toEqual({
      burstCount: 1,
      burstDurationsSec: [0.2],
      plateauReachedRatio: 1,
      avgEffectiveMultiplier: 2,
      viralOnly: true,
    });
    expect(run.deaths).toEqual([
      {
        tsSec: expect.closeTo(356.0 - 339.0, 2),
        victim: "BenchPress",
        damage: 550,
        maxDamage: 900,
        killer: "Executioner Gorth",
        weapon: "TankRocketLauncher",
      },
    ]);
  });

  it("parses CLIENT aborted run with no OnAgentCreated and no level prefix in death line", () => {
    const lines = [
      "1170.000 Script [Info]: ThemedSquadOverlay.lua: Pending mission: SolNode183_Hard",
      "1173.150 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "1177.253 Script [Info]: PveDeathMatch.lua: ScopeDebug: Hide from PveDeathMatch",
      "1177.591 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "1177.700 Net [Info]: AddPlayerToSession(BenchPress\uE000,mm=111,private=0,teamId=0)",
      "1177.800 Net [Info]: AddPlayerToSession(SquadMate\uE000,mm=222,private=0,teamId=0)",
      "1184.079 Script [Info]: PveDeathMatch.lua: ScopeDebug: Show from PveDeathMatch",
      "1190.000 Game [Info]: BenchPress\uE000 was killed by 1,200 / 2,000 damage from a Executioner Gorth using a TankRocketLauncher",
      "1213.040 Script [Info]: EndOfMatch.lua: Initialize",
      "1218.961 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];

    const [entry] = feedAll(lines);
    expect(entry.reason).toBe("aborted");
    const run = entry.parsed!;
    expect(run.confirmed).toBe(true);
    expect(run.role).toBe("CLIENT");
    expect(run.mode).toBe("UNKNOWN");
    expect(run.outcome).toBe("ABORTED");
    expect(run.players).toEqual(["BenchPress", "SquadMate"]);
    expect(run.durationSec).toBeCloseTo(1213.04 - 1177.591, 3);
    expect(run.spawns).toBeUndefined();
    expect(run.loadoutAudit).toBeUndefined();
    expect(run.deaths[0]).toMatchObject({
      victim: "BenchPress",
      damage: 1200,
      maxDamage: 2000,
      killer: "Executioner Gorth",
    });
  });

  it("handles leading ! timestamps on lines", () => {
    const parser = createArenaEndoParser();
    parser.feedLine(
      "!100.000 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
    );
    parser.feedLine(
      "!102.500 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
    );
    parser.feedLine("!150.500 Script [Info]: PveDeathMatch.lua: round over.");
    parser.feedLine("!155.000 Script [Info]: EndOfMatch.lua: Initialize");
    parser.feedLine("!155.001 Script [Info]: EndOfMatch.lua: Mission Succeeded");
    const end = parser.feedLine("!160.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0");
    expect(end).toEqual({ type: "run-end", reason: "completed" });
    const run = parser.finalize()!;
    expect(run.t0).toBe(102.5);
    expect(run.durationSec).toBeCloseTo(155.001 - 102.5, 3);
  });

  it("detects RevenantAfflictionAugmentCard as Reave and attributes frameWeapons per Warframe", () => {
    const lines = [
      "100.000 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "100.000 Game [Info]: Server::LoadClient: Context objects:",
      "100.000 Game [Info]: /Lotus/Powersuits/Operator/ChildOperatorSuitRemaster",
      "100.000 Game [Info]: /Lotus/Powersuits/Infestation/InfestationPrime",
      "100.000 Game [Info]: /Lotus/Weapons/Tenno/Pistols/PrimeAkarius/PrimeAkariusWeapon",
      "100.000 Game [Info]: /Lotus/Upgrades/Mods/DualSource/Melee/RipkasShotgunMod",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraPrime",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraCageAugmentCard",
      "100.000 Game [Info]: /Lotus/Powersuits/Revenant/RevenantAfflictionAugmentCard",
      "100.000 Game [Info]: /Lotus/Weapons/VoidTrader/PrismaSkana",
      "101.000 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "102.000 Game [Info]: OnStateStarted, mission type=MT_ARENA",
      "170.000 Script [Info]: EndOfMatch.lua: Initialize",
      "173.100 Script [Info]: EndOfMatch.lua: Mission Succeeded",
      "175.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];
    const [entry] = feedAll(lines);
    const run = entry.parsed!;
    expect(run.durationSec).toBeCloseTo(71.1, 2);
    expect(run.loadoutAudit?.hasReave).toBe(true);
    expect(run.loadoutAudit?.hasAkariusRipkas).toBe(true);
    expect(run.loadoutAudit?.khoraHasRipkas).toBeUndefined();
    expect(run.loadoutAudit?.frameWeapons).toEqual({
      prismaSkana: "Khora Prime",
      akariusRipkas: "Nidus Prime",
    });
    expect(run.loadoutAudit?.frameMelees).toEqual({
      nidus: "Ripkas",
      khora: "Prisma Skana",
    });
  });

  it("does not merge Akarius and Ripkas across different frames and attributes each melee accurately", () => {
    const lines = [
      "100.000 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "100.000 Game [Info]: Server::LoadClient: Context objects:",
      "100.000 Game [Info]: /Lotus/Powersuits/Infestation/InfestationPrime",
      "100.000 Game [Info]: /Lotus/Weapons/Tenno/Pistols/PrimeAkarius/PrimeAkariusWeapon",
      "100.000 Game [Info]: /Lotus/Weapons/VoidTrader/PrismaSkana",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraPrime",
      "100.000 Game [Info]: /Lotus/Powersuits/Revenant/RevenantAfflictionAugmentCard",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraCageAugmentCard",
      "100.000 Game [Info]: /Lotus/Weapons/Grineer/Melee/GrineerClaws/GrnClaws",
      "100.000 Game [Info]: /Lotus/Upgrades/Mods/DualSource/Melee/RipkasShotgunMod",
      "101.000 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "102.000 Game [Info]: OnStateStarted, mission type=MT_ARENA",
      "170.000 Script [Info]: EndOfMatch.lua: Mission Succeeded",
      "175.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];
    const [entry] = feedAll(lines);
    const run = entry.parsed!;
    expect(run.loadoutAudit?.hasReave).toBe(true);
    expect(run.loadoutAudit?.hasAkariusRipkas).toBe(false);
    expect(run.loadoutAudit?.khoraHasRipkas).toBe(true);
    expect(run.loadoutAudit?.frameWeapons).toEqual({
      prismaSkana: "Nidus Prime",
    });
    expect(run.loadoutAudit?.frameMelees).toEqual({
      nidus: "Prisma Skana",
      khora: "Ripkas",
    });
  });

  it("sets khoraHasRipkas when Khora equips Ripkas even without Reave", () => {
    const lines = [
      "100.000 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "100.000 Game [Info]: Server::LoadClient: Context objects:",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraPrime",
      "100.000 Game [Info]: /Lotus/Powersuits/Khora/KhoraCageAugmentCard",
      "100.000 Game [Info]: /Lotus/Upgrades/Mods/DualSource/Melee/RipkasShotgunMod",
      "101.000 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "102.000 Game [Info]: OnStateStarted, mission type=MT_ARENA",
      "170.000 Script [Info]: EndOfMatch.lua: Mission Succeeded",
      "175.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];
    const [entry] = feedAll(lines);
    const run = entry.parsed!;
    expect(run.loadoutAudit?.hasReave).toBe(false);
    expect(run.loadoutAudit?.khoraHasRipkas).toBe(true);
    expect(run.loadoutAudit?.frameMelees).toEqual({ khora: "Ripkas" });
  });

  it("parses EndOfMatch MISSION_REWARD_CREDITS", () => {
    const lines = [
      "100.000 Sys [Info]: RegionMgrImpl::SetLevel /Lotus/Levels/KelaArenas/OceanArena.level",
      "101.000 Sys [Info]: ===[ Game successfully connected to: /Lotus/Levels/KelaArenas/OceanArena.level ]===",
      "102.000 Game [Info]: OnStateStarted, mission type=MT_ARENA",
      "170.000 Script [Info]: EndOfMatch.lua: Initialize",
      "172.000 Script [Info]: EndOfMatch.lua: NotifyTagMultiple(MISSION_REWARD_CREDITS): 14400",
      "173.100 Script [Info]: EndOfMatch.lua: Mission Succeeded",
      "175.000 Script [Info]: EndOfMatch.lua: DBG: HudVis 0",
    ];
    const [entry] = feedAll(lines);
    const run = entry.parsed!;
    expect(run.missionRewardCredits).toBe(14400);
  });
});
