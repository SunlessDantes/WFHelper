import { EE_LOG_LINE_TS } from "./arbiRunParser";
import { stripPlatformGlyphs } from "./tradeLogSanitize";
import type {
  ArenaEndoDeath,
  ArenaEndoLoadoutAudit,
  ArenaEndoMode,
  ArenaEndoOutcome,
  ArenaEndoPrimerTelemetry,
  ArenaEndoRole,
  ArenaEndoRunEndReason,
  ArenaEndoSpawns,
  ArenaEndoWave,
} from "../config/shared/arenaEndoTypes";

const NODE_ID = "SolNode183_Hard";
const LEVEL_PATH = "/Lotus/Levels/KelaArenas/OceanArena.level";
const SET_LEVEL_MARKER = "Sys [Info]: RegionMgrImpl::SetLevel ";
const SET_LEVEL_ARENA = `${SET_LEVEL_MARKER}${LEVEL_PATH}`;
const CONNECTED_ARENA = `Game successfully connected to: ${LEVEL_PATH}`;
const CONTEXT_OBJECTS_MARKER = "Server::LoadClient: Context objects:";
const SCOPE_SHOW_MARKER = "PveDeathMatch.lua: ScopeDebug: Show from PveDeathMatch";
const ROUND_OVER_MARKER = "PveDeathMatch.lua: round over.";
const ABORT_MARKER = "TopMenu.lua: Abort: host/no session";
const EOM_INIT_MARKER = "EndOfMatch.lua: Initialize";
const EOM_SUCCESS_MARKER = "EndOfMatch.lua: Mission Succeeded";
const EOM_HUD_VIS_0_MARKER = "EndOfMatch.lua: DBG: HudVis 0";
const MISSION_REWARD_CREDITS_RE =
  /EndOfMatch\.lua:\s*NotifyTagMultiple\(MISSION_REWARD_CREDITS\):\s*([\d,]+)/;
const BOOSTER_MARKER =
  "Notifications.lua: Notifications: Found unknown booster type: /Lotus/Types/Boosters/ModDropChanceBooster";
const ENDO_ICON_MARKER =
  "/Lotus/Interface/Icons/StoreIcons/Currency/EndoIconRenderLarge.png) Found 1 items";

const PENDING_NODE_RE = /(?:"name":"SolNode183_Hard"|Pending mission:\s*SolNode183_Hard)/;
const STATE_STARTED_ARENA_RE = /Game \[Info\]: OnStateStarted, mission type=MT_ARENA/;
const ADD_PLAYER_RE = /Net \[Info\]: AddPlayerToSession\(([^,]+),/;
const LOADOUT_LOADED_RE = /Game \[Info\]: (.+?) loadout loader finished/;
const CONTEXT_ASSET_RE = /Game \[Info\]: (\/Lotus\/\S+)/;
const DEATH_RE =
  /Game \[Info\]: (.+?) was killed by ([\d,]+) \/ ([\d,]+) damage from a (?:level \d+ )?(.+?) using a (\S+)/;
const AGENT_CREATED_RE =
  /AI \[Info\]: OnAgentCreated \/Npc\/([A-Za-z]+?)(\d+)\s+Live (\d+) Spawned (\d+)\s*(Ignored\s+)?Ticking (\d+) Paused (\d+) IgnoredTicking (\d+) MonitoredTicking (\d+)/;
const NEG_DMG_RE =
  /Game \[Warning\]: Negative dmg dealt to (-?\d+) - (-?\d+), damage amount=(-?[\d.eE+-]+)/;

const WAVE_GAP_SEC = 2.0;
const RESPAWN_DELAY_SEC = 8.0;
const FINAL_KILL_OFFSET_SEC = 0.15;
const PRIMER_BURST_GAP_SEC = 2.5;
const PREKILL_GRACE_SEC = 1.0;

const CHAMPION_LABELS: Readonly<Record<string, string>> = {
  NightmareGrineerChampionBeastmasterAgent: "Zura",
  NightmareGrineerChampionChargerAgent: "Garesh",
  NightmareGrineerChampionEngineerAgent: "Reth",
  NightmareGrineerChampionGruntAgent: "Nok",
  NightmareGrineerChampionHealerAgent: "Dok Thul",
  NightmareGrineerChampionHeavyAgent: "Dhurnam",
  NightmareGrineerChampionJetpackAgent: "Vay Molta",
  NightmareGrineerChampionSniperAgent: "Harkonar",
  NightmareGrineerChampionTankAgent: "Gorth",
};

type ArenaEndoParserEvent =
  | { type: "run-start"; gameTimeSec: number }
  | { type: "run-end"; reason: ArenaEndoRunEndReason };

export interface ArenaEndoParsedRun {
  confirmed: boolean;
  role: ArenaEndoRole;
  node: string;
  t0: number;
  runStartSec: number;
  runEndSec: number | null;
  lastActivitySec: number;
  durationSec: number;
  outcome: ArenaEndoOutcome;
  mode: ArenaEndoMode;
  boosterDetectedLocal: boolean;
  missionRewardCredits?: number;
  firstEndoIconSec: number | null;
  players: string[];
  loadoutAudit?: ArenaEndoLoadoutAudit;
  spawns?: ArenaEndoSpawns;
  primerTelemetry?: ArenaEndoPrimerTelemetry;
  deaths: ArenaEndoDeath[];
}

interface ArenaEndoParser {
  feedLine(line: string): ArenaEndoParserEvent | null;
  isRunActive(): boolean;
  lastActivitySec(): number;
  activityCount(): number;
  finalize(): ArenaEndoParsedRun | null;
  reset(): void;
}

interface ChampSpawn {
  tsSec: number;
  agentClass: string;
  archetype: string;
}

interface NegDmgTick {
  tsSec: number;
  hp: number;
  roundedDmg: number;
  exactDmg: number;
}

interface RunState {
  confirmed: boolean;
  role: ArenaEndoRole;
  node: string;
  setLevelSec: number;
  connectedSec: number | null;
  stateStartedSec: number | null;
  introEndSec: number | null;
  roundOverSec: number | null;
  abortSec: number | null;
  eomInitSec: number | null;
  eomSuccessSec: number | null;
  missionSucceeded: boolean;
  boosterDetectedLocal: boolean;
  missionRewardCredits: number | null;
  firstEndoIconSec: number | null;
  lastActivitySec: number;
  eventCount: number;
  runEndSec: number | null;
  ended: boolean;
  inContextBlock: boolean;
  contextPaths: string[];
  players: string[];
  champSpawns: ChampSpawn[];
  subSpawns: { hyekkas: number; drones: number; decoys: number; turrets: number };
  negDmgTicks: NegDmgTick[];
  deaths: ArenaEndoDeath[];
}

const FRAME_LABEL_RE = /^\/Lotus\/Powersuits\/([^/]+)\/([^/]+)$/;

function formatFrameLabel(folder: string, asset: string): string | null {
  if (folder === "Operator" || folder === "Npc" || folder === "Sentinel") return null;
  // Filter out ability/augment/skin entries — Warframe suit entries never end in Card/Ability/Skin/Helmet/Anims
  if (/(?:Card|Ability|Augment|Skin|Helmet|Anims|Effects)$/i.test(asset)) return null;
  const known: Readonly<Record<string, string>> = {
    Necro: "Nekros",
    Infestation: "Nidus",
    Khora: "Khora",
    Revenant: "Revenant",
    Mag: "Mag",
    Volt: "Volt",
    Nova: "Nova",
    Wisp: "Wisp",
    Saryn: "Saryn",
  };
  const base = known[folder] ?? folder;
  const isPrime = /Prime$/i.test(asset);
  return isPrime ? `${base} Prime` : base;
}

const GENERIC_MELEE_RE =
  /^\/Lotus\/Weapons\/.*\/Melee\/(?!.*(?:MeleeTrees|Anims|Skin|Attachment|Customization))[^/]+\/([^/]+)$/;

function resolveMeleeLabel(entry: string): string | null {
  if (entry.includes("ArchMelee")) return null;
  if (entry.includes("PrismaSkana")) return "Prisma Skana";
  if (
    entry.includes("GrnClaws") ||
    entry.includes("RipkasShotgunMod") ||
    entry.includes("Ripkas")
  ) {
    return "Ripkas";
  }
  if (entry.includes("ZarimanTonfaWeapon")) return "Praedos";
  if (entry.includes("ZarimanDaggerWeapon")) return "Innodem";
  if (entry.includes("CeramicDagger")) return "Ceramic Dagger";
  const match = GENERIC_MELEE_RE.exec(entry);
  if (!match) return null;
  const cleaned = match[1].replace(/(?:Weapon|Melee)$/i, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return cleaned.trim() || null;
}

function resolveFrameWeapons(paths: readonly string[]): {
  frameWeapons: {
    prismaSkana?: string;
    akariusRipkas?: string;
  };
  frameMelees: {
    nidus?: string;
    khora?: string;
  };
  khoraHasRipkas: boolean;
  hasAkariusRipkas: boolean;
} {
  let currentFrame: string | null = null;
  let prismaSkanaFrame: string | undefined;
  const akariusFrames = new Set<string>();
  const ripkasFrames = new Set<string>();
  const frameMelees: { nidus?: string; khora?: string } = {};
  let khoraHasRipkas = false;

  for (const entry of paths) {
    const m = FRAME_LABEL_RE.exec(entry);
    if (m) {
      const label = formatFrameLabel(m[1], m[2]);
      if (label) {
        currentFrame = label;
        continue;
      }
    }
    if (!currentFrame) continue;
    if (!prismaSkanaFrame && entry.includes("PrismaSkana")) {
      prismaSkanaFrame = currentFrame;
    }
    if (entry.includes("PrimeAkariusWeapon")) {
      akariusFrames.add(currentFrame);
    }
    if (
      entry.includes("GrnClaws") ||
      entry.includes("RipkasShotgunMod") ||
      entry.includes("Ripkas")
    ) {
      ripkasFrames.add(currentFrame);
      if (currentFrame.startsWith("Khora")) {
        khoraHasRipkas = true;
      }
    }
    const melee = resolveMeleeLabel(entry);
    if (melee) {
      if (currentFrame.startsWith("Nidus") && !frameMelees.nidus) {
        frameMelees.nidus = melee;
      } else if (currentFrame.startsWith("Khora") && !frameMelees.khora) {
        frameMelees.khora = melee;
      }
    }
  }

  const frameWeapons: { prismaSkana?: string; akariusRipkas?: string } = {};
  if (prismaSkanaFrame) frameWeapons.prismaSkana = prismaSkanaFrame;
  for (const frame of akariusFrames) {
    if (ripkasFrames.has(frame)) {
      frameWeapons.akariusRipkas = frame;
      break;
    }
  }
  return {
    frameWeapons,
    frameMelees,
    khoraHasRipkas,
    hasAkariusRipkas: Boolean(frameWeapons.akariusRipkas),
  };
}

function buildLoadoutAudit(paths: readonly string[]): ArenaEndoLoadoutAudit {
  const pathSet = new Set(paths);
  const countMatches = (needle: string): number =>
    paths.reduce((acc, entry) => acc + (entry.includes(needle) ? 1 : 0), 0);
  const hasAny = (needle: string): boolean => {
    for (const entry of pathSet) {
      if (entry.includes(needle)) return true;
    }
    return false;
  };

  const hasNekros = hasAny("/Powersuits/Necro/");
  const hasKhora = hasAny("/Powersuits/Khora/");
  const despoilCount = countMatches("SearchTheDeadAugmentCard");
  const pilferingDome = hasAny("KhoraCageAugmentCard");
  const hasPrismaSkana = hasAny("PrismaSkana");
  const hasReave = hasAny("RevenantAfflictionAbility") || hasAny("RevenantAfflictionAugmentCard");
  const hasGlaxion = hasAny("CrpFreezeRayVandalRifle");
  const hasCaustic = hasAny("CorrosiveFireRateRifleMod");
  const { frameWeapons, frameMelees, khoraHasRipkas, hasAkariusRipkas } =
    resolveFrameWeapons(paths);

  const warnings: string[] = [];
  if (hasNekros && despoilCount === 0) {
    warnings.push("Missing Despoil (SearchTheDeadAugmentCard)");
  }
  if (hasKhora && !pilferingDome) {
    warnings.push("Missing Pilfering Strangledome (KhoraCageAugmentCard)");
  }

  return {
    despoilCount,
    pilferingDome,
    hasPrismaSkana,
    hasAkariusRipkas,
    ...(khoraHasRipkas ? { khoraHasRipkas: true } : {}),
    hasReave,
    glaxionViralOnly: hasGlaxion ? !hasCaustic : null,
    ...(Object.keys(frameWeapons).length > 0 ? { frameWeapons } : {}),
    ...(Object.keys(frameMelees).length > 0 ? { frameMelees } : {}),
    warnings,
  };
}

function buildSpawns(
  r: RunState,
  outcome: ArenaEndoOutcome,
): { mode: ArenaEndoMode; spawns: ArenaEndoSpawns } {
  const waves: ArenaEndoWave[] = [];
  let current: ChampSpawn[] = [];

  for (const spawn of r.champSpawns) {
    const prev = current[current.length - 1];
    if (prev && spawn.tsSec - prev.tsSec > WAVE_GAP_SEC) {
      waves.push(waveFromCluster(waves.length + 1, current));
      current = [];
    }
    current.push(spawn);
  }
  if (current.length > 0) {
    waves.push(waveFromCluster(waves.length + 1, current));
  }

  const w1Count = waves[0]?.champCount ?? 0;
  const totalChamps = r.champSpawns.length;
  const mode: ArenaEndoMode = w1Count === 8 ? "REIN" : w1Count === 5 ? "NON_REIN" : "UNKNOWN";

  for (let i = 0; i < waves.length; i += 1) {
    const wave = waves[i];
    const next = waves[i + 1];
    const estDeathSec = next
      ? next.startSec - RESPAWN_DELAY_SEC
      : r.roundOverSec !== null
        ? r.roundOverSec - FINAL_KILL_OFFSET_SEC
        : null;
    wave.estDeathSec = estDeathSec;
    wave.ttkSec = estDeathSec !== null ? Math.max(0, estDeathSec - wave.startSec) : null;
    const firstNegTick = r.negDmgTicks.find(
      (tick) =>
        tick.tsSec >= wave.startSec && (estDeathSec === null || tick.tsSec <= estDeathSec + 0.5),
    );
    wave.trueTtkSec =
      firstNegTick && estDeathSec !== null ? Math.max(0, estDeathSec - firstNegTick.tsSec) : null;
    wave.killSpreadSec =
      next && next.champCount >= 2 && next.endSec !== undefined
        ? Math.round(Math.max(0, next.endSec - next.startSec) * 1000) / 1000
        : null;
  }

  const zuraCount = r.champSpawns.filter(
    (spawn) => spawn.agentClass === "NightmareGrineerChampionBeastmasterAgent",
  ).length;
  const dhurnamCount = r.champSpawns.filter(
    (spawn) => spawn.agentClass === "NightmareGrineerChampionHeavyAgent",
  ).length;
  const prekillCandidate =
    waves.length >= 2 &&
    r.introEndSec !== null &&
    waves[1].startSec - RESPAWN_DELAY_SEC <= r.introEndSec + PREKILL_GRACE_SEC;
  const minBuggedKills = outcome === "SUCCEEDED" ? Math.max(0, 25 - totalChamps) : 0;
  const addCount = r.subSpawns.hyekkas + r.subSpawns.drones;
  const highAddBugRisk = (mode === "REIN" && addCount >= 8) || addCount >= 15;

  return {
    mode,
    spawns: {
      waves,
      totalChamps,
      zuraCount,
      dhurnamCount,
      subSpawns: { ...r.subSpawns },
      prekillCandidate,
      minBuggedKills,
      highAddBugRisk,
    },
  };
}

function waveFromCluster(index: number, cluster: ChampSpawn[]): ArenaEndoWave {
  return {
    index,
    startSec: cluster[0].tsSec,
    endSec: cluster[cluster.length - 1].tsSec,
    champCount: cluster.length,
    archetypes: cluster.map((spawn) => spawn.archetype),
    estDeathSec: null,
    ttkSec: null,
    trueTtkSec: null,
    killSpreadSec: null,
  };
}

function buildPrimerTelemetry(
  ticks: readonly NegDmgTick[],
  loadout: ArenaEndoLoadoutAudit | undefined,
): ArenaEndoPrimerTelemetry | undefined {
  if (ticks.length === 0) return undefined;

  const bursts: NegDmgTick[][] = [];
  let current: NegDmgTick[] = [];
  for (const tick of ticks) {
    const prev = current[current.length - 1];
    if (prev && tick.tsSec - prev.tsSec > PRIMER_BURST_GAP_SEC) {
      bursts.push(current);
      current = [];
    }
    current.push(tick);
  }
  if (current.length > 0) bursts.push(current);

  const burstDurationsSec: number[] = [];
  let plateauCount = 0;
  const multipliers: number[] = [];

  for (const burst of bursts) {
    const posHp = burst.filter((t) => t.hp > 0);
    if (posHp.length > 0) {
      const dur = Math.max(0, posHp[posHp.length - 1].tsSec - posHp[0].tsSec);
      burstDurationsSec.push(Math.round(dur * 1000) / 1000);
    }

    const sample = posHp.length > 0 ? posHp : burst;
    const absDamages = sample.map((t) => Math.abs(t.exactDmg)).filter((d) => d > 0);
    if (absDamages.length === 0) continue;

    const peak = Math.max(...absDamages);
    const first = absDamages[0];
    if (first > 0) multipliers.push(peak / first);

    const plateauTicks = absDamages.filter((d) => d >= peak * 0.95).length;
    if (plateauTicks >= 2) plateauCount += 1;
  }

  const avgEffectiveMultiplier =
    multipliers.length > 0
      ? Math.round((multipliers.reduce((a, b) => a + b, 0) / multipliers.length) * 100) / 100
      : null;

  return {
    burstCount: bursts.length,
    burstDurationsSec,
    plateauReachedRatio: Math.round((plateauCount / bursts.length) * 1000) / 1000,
    avgEffectiveMultiplier,
    viralOnly: loadout?.glaxionViralOnly ?? null,
  };
}

export function createArenaEndoParser(): ArenaEndoParser {
  let run: RunState | null = null;
  let pendingSpNode = false;

  function startRun(ts: number): ArenaEndoParserEvent {
    run = {
      confirmed: false,
      role: "CLIENT",
      node: NODE_ID,
      setLevelSec: ts,
      connectedSec: null,
      stateStartedSec: null,
      introEndSec: null,
      roundOverSec: null,
      abortSec: null,
      eomInitSec: null,
      eomSuccessSec: null,
      missionSucceeded: false,
      boosterDetectedLocal: false,
      missionRewardCredits: null,
      firstEndoIconSec: null,
      lastActivitySec: ts,
      eventCount: 1,
      runEndSec: null,
      ended: false,
      inContextBlock: false,
      contextPaths: [],
      players: [],
      champSpawns: [],
      subSpawns: { hyekkas: 0, drones: 0, decoys: 0, turrets: 0 },
      negDmgTicks: [],
      deaths: [],
    };
    return { type: "run-start", gameTimeSec: ts };
  }

  function endRun(r: RunState, ts: number, reason: ArenaEndoRunEndReason): ArenaEndoParserEvent {
    if (ts > 0) r.runEndSec = ts;
    r.ended = true;
    r.inContextBlock = false;
    return { type: "run-end", reason };
  }

  function feedLine(line: string): ArenaEndoParserEvent | null {
    if (!line) return null;

    const tsMatch = line.match(EE_LOG_LINE_TS);
    const ts = tsMatch ? parseFloat(tsMatch[1]) : 0;

    if (PENDING_NODE_RE.test(line)) {
      pendingSpNode = true;
    }

    if (line.includes(SET_LEVEL_MARKER)) {
      if (line.includes(SET_LEVEL_ARENA)) {
        if (run && !run.ended) {
          return endRun(run, ts, "new-run");
        }
        return startRun(ts);
      }
      // During a live run Warframe emits sub-scene SetLevel lines (LisetInFlight,
      // KelaNewPortrait, GrineerCrowdPortrait, MissionEndA, orbiter .lp) that must
      // not close the capture; only clear pending node state when idle.
      if (!run || run.ended) {
        pendingSpNode = false;
      }
      return null;
    }

    if (!run || run.ended) return null;
    const r = run;
    if (ts > 0) r.lastActivitySec = Math.max(r.lastActivitySec, ts);

    if (line.includes(CONNECTED_ARENA)) {
      r.confirmed = true;
      r.connectedSec = ts;
      r.inContextBlock = false;
      r.eventCount += 1;
      if (pendingSpNode) r.node = NODE_ID;
      pendingSpNode = false;
      return null;
    }

    if (line.includes(CONTEXT_OBJECTS_MARKER)) {
      // On Client aborts, Warframe logs Server::LoadClient while returning to the
      // solo orbiter session; only a pre-connect block marks the player as HOST.
      if (r.connectedSec === null) {
        r.role = "HOST";
        r.inContextBlock = true;
      }
      return null;
    }

    if (r.inContextBlock) {
      const assetMatch = line.match(CONTEXT_ASSET_RE);
      if (assetMatch) {
        r.contextPaths.push(assetMatch[1]);
        return null;
      }
      if (!line.includes("Game [Info]:")) {
        r.inContextBlock = false;
      }
    }

    if (r.stateStartedSec === null && ts > 0 && STATE_STARTED_ARENA_RE.test(line)) {
      r.stateStartedSec = ts;
      r.eventCount += 1;
      return null;
    }

    if (line.includes(SCOPE_SHOW_MARKER)) {
      r.introEndSec = ts;
      r.eventCount += 1;
      return null;
    }

    if (line.includes(ROUND_OVER_MARKER)) {
      r.roundOverSec = ts;
      r.eventCount += 1;
      return null;
    }

    if (line.includes(ABORT_MARKER)) {
      r.abortSec = ts;
      r.eventCount += 1;
      return null;
    }

    if (line.includes(EOM_INIT_MARKER)) {
      r.eomInitSec = ts;
      r.eventCount += 1;
      return null;
    }

    if (line.includes(EOM_SUCCESS_MARKER)) {
      r.missionSucceeded = true;
      if (r.eomSuccessSec === null) r.eomSuccessSec = ts;
      r.eventCount += 1;
      // Keep the capture open until DBG: HudVis 0 so ModDropChanceBooster lines
      // emitted on the End-of-Match screen are captured accurately.
      return null;
    }

    if (r.eomInitSec !== null && line.includes(EOM_HUD_VIS_0_MARKER)) {
      return endRun(r, ts, r.missionSucceeded ? "completed" : "aborted");
    }

    if (line.includes(BOOSTER_MARKER)) {
      r.boosterDetectedLocal = true;
      return null;
    }

    if (line.includes("MISSION_REWARD_CREDITS")) {
      const m = line.match(MISSION_REWARD_CREDITS_RE);
      if (m) {
        const credits = Number.parseInt(m[1].replace(/,/g, ""), 10);
        if (Number.isFinite(credits) && credits > 0) {
          r.missionRewardCredits = credits;
        }
      }
      return null;
    }

    if (r.firstEndoIconSec === null && line.includes(ENDO_ICON_MARKER)) {
      const origin = r.stateStartedSec ?? r.connectedSec ?? r.setLevelSec;
      r.firstEndoIconSec = Math.max(0, ts - origin);
      return null;
    }

    if (line.includes("AddPlayerToSession(")) {
      const m = line.match(ADD_PLAYER_RE);
      const name = m ? stripPlatformGlyphs(m[1]) : "";
      if (name && !r.players.includes(name)) r.players.push(name);
      return null;
    }

    if (line.includes("loadout loader finished")) {
      const m = line.match(LOADOUT_LOADED_RE);
      const name = m ? stripPlatformGlyphs(m[1]) : "";
      if (name && !r.players.includes(name)) r.players.push(name);
      return null;
    }

    if (line.includes("OnAgentCreated")) {
      const m = line.match(AGENT_CREATED_RE);
      if (m) {
        r.role = "HOST";
        r.eventCount += 1;
        const agentClass = m[1];
        if (agentClass.startsWith("NightmareGrineerChampion") && !agentClass.includes("Decoy")) {
          r.champSpawns.push({
            tsSec: ts,
            agentClass,
            archetype:
              CHAMPION_LABELS[agentClass] ??
              agentClass.replace(/^NightmareGrineerChampion|Agent$/g, ""),
          });
        } else if (agentClass === "CombatCatbrowAgent") {
          r.subSpawns.hyekkas += 1;
        } else if (agentClass === "GruntDroneAgent") {
          r.subSpawns.drones += 1;
        } else if (agentClass === "GrineerChampionSniperDecoyAgent") {
          r.subSpawns.decoys += 1;
        } else if (agentClass === "EngineerRollerAutoTurret") {
          r.subSpawns.turrets += 1;
        }
      }
      return null;
    }

    if (line.includes("Negative dmg dealt to")) {
      const m = line.match(NEG_DMG_RE);
      if (m) {
        const hp = parseInt(m[1], 10);
        const roundedDmg = parseInt(m[2], 10);
        const exactDmg = parseFloat(m[3]);
        if (Number.isFinite(hp) && Number.isFinite(exactDmg)) {
          r.negDmgTicks.push({ tsSec: ts, hp, roundedDmg, exactDmg });
          r.eventCount += 1;
        }
      }
      return null;
    }

    if (line.includes("was killed by")) {
      const m = line.match(DEATH_RE);
      if (m) {
        const origin = r.stateStartedSec ?? r.connectedSec ?? r.setLevelSec;
        r.deaths.push({
          tsSec: Math.max(0, ts - origin),
          victim: stripPlatformGlyphs(m[1]),
          damage: parseInt(m[2].replace(/,/g, ""), 10),
          maxDamage: parseInt(m[3].replace(/,/g, ""), 10),
          killer: m[4].trim(),
          weapon: m[5].trim(),
        });
        r.eventCount += 1;
      }
    }

    return null;
  }

  function finalize(): ArenaEndoParsedRun | null {
    if (!run) return null;
    const r = run;
    run = null;

    const t0 = r.stateStartedSec ?? r.connectedSec ?? r.setLevelSec;
    const durationStart = r.stateStartedSec ?? r.connectedSec ?? r.setLevelSec;
    const endSec =
      r.eomSuccessSec ??
      r.eomInitSec ??
      r.abortSec ??
      r.roundOverSec ??
      r.runEndSec ??
      r.lastActivitySec;
    const durationSec = Math.max(0, endSec - durationStart);
    const outcome: ArenaEndoOutcome = r.missionSucceeded ? "SUCCEEDED" : "ABORTED";

    let loadoutAudit: ArenaEndoLoadoutAudit | undefined;
    let spawns: ArenaEndoSpawns | undefined;
    let mode: ArenaEndoMode = "UNKNOWN";

    if (r.role === "HOST") {
      if (r.contextPaths.length > 0) {
        loadoutAudit = buildLoadoutAudit(r.contextPaths);
      }
      if (r.champSpawns.length > 0) {
        const built = buildSpawns(r, outcome);
        mode = built.mode;
        spawns = built.spawns;
      }
    }

    const primerTelemetry = buildPrimerTelemetry(r.negDmgTicks, loadoutAudit);

    return {
      confirmed: r.confirmed,
      role: r.role,
      node: r.node,
      t0,
      runStartSec: t0,
      runEndSec: r.runEndSec,
      lastActivitySec: r.lastActivitySec,
      durationSec,
      outcome,
      mode,
      boosterDetectedLocal: r.boosterDetectedLocal,
      ...(r.missionRewardCredits !== null ? { missionRewardCredits: r.missionRewardCredits } : {}),
      firstEndoIconSec: r.firstEndoIconSec,
      players: r.players,
      ...(loadoutAudit ? { loadoutAudit } : {}),
      ...(spawns ? { spawns } : {}),
      ...(primerTelemetry ? { primerTelemetry } : {}),
      deaths: r.deaths,
    };
  }

  return {
    feedLine,
    isRunActive: () => run !== null && !run.ended,
    lastActivitySec: () => run?.lastActivitySec ?? 0,
    activityCount: () => run?.eventCount ?? 0,
    finalize,
    reset: () => {
      run = null;
      pendingSpNode = false;
    },
  };
}
