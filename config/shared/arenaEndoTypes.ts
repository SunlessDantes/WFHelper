type ArenaEndoRunSource = "live" | "imported";

export type ArenaEndoRole = "HOST" | "CLIENT";
export type ArenaEndoOutcome = "SUCCEEDED" | "ABORTED";
export type ArenaEndoMode = "REIN" | "NON_REIN" | "UNKNOWN";
export type ArenaEndoModifier = "TE" | "RAD" | "REIN" | "UNKNOWN";

export const ARENA_ENDO_MODIFIERS: readonly Exclude<ArenaEndoModifier, "UNKNOWN">[] = [
  "TE",
  "RAD",
  "REIN",
];

export function formatArenaEndoNode(node: string): string {
  if (node === "SolNode183_Hard" || node === "SolNode183") return "Vodyanoi (Sedna)";
  return node;
}

export const ARENA_ENDO_MODIFIER_LABELS: Readonly<Record<ArenaEndoModifier, string>> = {
  TE: "TE",
  RAD: "RAD",
  REIN: "REIN",
  UNKNOWN: "—",
};

export const ARENA_ENDO_MODIFIER_FULL_NAMES: Readonly<Record<ArenaEndoModifier, string>> = {
  TE: "Tougher Enemies",
  RAD: "Reduced Ability Duration",
  REIN: "Reinforcements",
  UNKNOWN: "Unknown",
};

export function effectiveArenaEndoModifier(
  run: Pick<ArenaEndoRunRecord, "ocr" | "mode">,
): ArenaEndoModifier {
  const ocrMod = run.ocr?.modifier;
  if (ocrMod && ocrMod !== "UNKNOWN") return ocrMod;
  if (run.mode === "REIN") return "REIN";
  return "UNKNOWN";
}

export type ArenaEndoRunEndReason =
  | "completed"
  | "aborted"
  | "mission-end"
  | "new-run"
  | "log-truncated"
  | "app-quit"
  | "inactivity"
  | "imported";

export interface ArenaEndoWave {
  index: number;
  startSec: number;
  endSec?: number;
  champCount: number;
  archetypes: string[];
  firstMonitoredTicking: number;
  estDeathSec: number | null;
  ttkSec: number | null;
  trueTtkSec?: number | null;
  killSpreadSec?: number | null;
  disrupted: boolean;
}

export interface ArenaEndoLoadoutAudit {
  despoilCount: number;
  nekrosRegenEquipped: boolean[];
  pilferingDome: boolean;
  hasPrismaSkana: boolean;
  hasAkariusRipkas: boolean;
  khoraHasRipkas?: boolean;
  hasReave: boolean;
  glaxionViralOnly: boolean | null;
  arcaneAcceleration: boolean;
  frameWeapons?: {
    prismaSkana?: string;
    akariusRipkas?: string;
  };
  warnings: string[];
}

interface ArenaEndoSubSpawns {
  hyekkas: number;
  drones: number;
  decoys: number;
  turrets: number;
}

export interface ArenaEndoSpawns {
  waves: ArenaEndoWave[];
  totalChamps: number;
  zuraCount: number;
  subSpawns: ArenaEndoSubSpawns;
  optimalWaveCount: number;
  waveEfficiencyDelta: number;
  prekillCandidate: boolean;
  minBuggedKills: number;
  highAddBugRisk: boolean;
}

export interface ArenaEndoPrimerTelemetry {
  burstCount: number;
  burstDurationsSec: number[];
  plateauReachedRatio: number;
  avgEffectiveMultiplier: number | null;
  viralOnly: boolean | null;
  arcaneAcceleration: boolean;
}

export interface ArenaEndoDeath {
  tsSec: number;
  victim: string;
  killer: string;
  weapon: string;
  damage: number;
  maxDamage: number;
}

interface ArenaEndoKillFeedFlag {
  tsSec: number;
  unit: string;
  confidence: number;
}

interface ArenaEndoOcr {
  endoTotal?: number;
  endoSource?: "ocr" | "player";
  modifier?: ArenaEndoModifier;
  modifierSource?: "ocr" | "player";
  killFeedAddFlags?: ArenaEndoKillFeedFlag[];
  waveCounterDeltas?: number[];
}

export interface ArenaEndoRunRecord {
  /** "YYYY-MM-DD_HH-mm-ss" wall clock at run start; also the .log.gz basename. */
  id: string;
  startedAt: number;
  endedAt: number;
  durationSec: number;
  role: ArenaEndoRole;
  node: string;
  t0: number;
  outcome: ArenaEndoOutcome;
  mode: ArenaEndoMode;
  boosterDetectedLocal: boolean;
  missionRewardCredits?: number;
  firstEndoIconSec: number | null;
  players?: string[];
  loadoutAudit?: ArenaEndoLoadoutAudit;
  spawns?: ArenaEndoSpawns;
  primerTelemetry?: ArenaEndoPrimerTelemetry;
  deaths: ArenaEndoDeath[];
  ocr?: ArenaEndoOcr;
  logFile: string | null;
  logSizeBytes: number;
  endReason: ArenaEndoRunEndReason;
  source: ArenaEndoRunSource;
  tags?: string[];
  endoStyle?: string;
  notes?: string;
  duplicateOf?: string;
}

export interface ArenaEndoRunsPayload {
  runs: ArenaEndoRunRecord[];
  diskUsageBytes: number;
}

export interface ArenaEndoImportResult {
  imported: ArenaEndoRunRecord[];
  skipped: number;
}

export interface ArenaEndoAnnotationPatch {
  endoTotal?: number | null;
  modifier?: ArenaEndoModifier | null;
  endoStyle?: string | null;
}
