import { withScope } from "./logger";
import { createRunTracker } from "./runTracker";
import { createArenaEndoParser } from "./arenaEndoParser";
import type { ArenaEndoParsedRun } from "./arenaEndoParser";
import type {
  ArenaEndoAnnotationPatch,
  ArenaEndoModifier,
  ArenaEndoRunEndReason,
  ArenaEndoRunRecord,
} from "../config/shared/arenaEndoTypes";

let _pendingOcrModifier: ArenaEndoModifier | null = null;
let _pendingOcrEndo: number | null = null;

export function setPendingArenaEndoModifier(modifier: ArenaEndoModifier | null): void {
  _pendingOcrModifier = modifier;
}

export function setPendingArenaEndoTotal(endoTotal: number | null): void {
  _pendingOcrEndo = endoTotal;
}

const tracker = createRunTracker<ArenaEndoParsedRun, ArenaEndoRunEndReason, ArenaEndoRunRecord>({
  log: withScope("arenaEndoTracker"),
  label: "[ArenaEndo]",
  indexFile: "arena-endo-runs.json",
  logsDir: "arena-endo-logs",
  createParser: createArenaEndoParser,
  skipReason(parsed) {
    if (!parsed.confirmed) return "never connected to OceanArena.level";
    if (parsed.durationSec < 1) return "duration under 1s";
    return null;
  },
  isRecord: (raw) => {
    const r = raw as Partial<ArenaEndoRunRecord>;
    return (
      (r.role === "HOST" || r.role === "CLIENT") &&
      typeof r.node === "string" &&
      Array.isArray(r.deaths)
    );
  },
  buildRecord(run, parsed, endReason, logSizeBytes) {
    const endSec = parsed.runEndSec ?? parsed.lastActivitySec;
    const gameElapsedMs = Math.max(0, (endSec - parsed.runStartSec) * 1000);
    const pendingMod = _pendingOcrModifier;
    const pendingEndo = _pendingOcrEndo;
    _pendingOcrModifier = null;
    _pendingOcrEndo = null;
    const hasOcrMod = pendingMod !== null && pendingMod !== "UNKNOWN";
    const hasOcrEndo = pendingEndo !== null && Number.isFinite(pendingEndo);
    const ocr =
      hasOcrMod || hasOcrEndo
        ? {
            ...(hasOcrMod ? { modifier: pendingMod, modifierSource: "ocr" as const } : {}),
            ...(hasOcrEndo ? { endoTotal: pendingEndo, endoSource: "ocr" as const } : {}),
          }
        : undefined;
    const mode = parsed.mode === "UNKNOWN" && pendingMod === "REIN" ? "REIN" : parsed.mode;
    return {
      id: run.id,
      startedAt: run.startedAt,
      endedAt: run.startedAt + gameElapsedMs,
      durationSec: parsed.durationSec,
      role: parsed.role,
      node: parsed.node,
      t0: parsed.t0,
      outcome: parsed.outcome,
      mode,
      boosterDetectedLocal: parsed.boosterDetectedLocal,
      ...(parsed.missionRewardCredits !== undefined
        ? { missionRewardCredits: parsed.missionRewardCredits }
        : {}),
      firstEndoIconSec: parsed.firstEndoIconSec,
      players: parsed.players,
      ...(parsed.loadoutAudit ? { loadoutAudit: parsed.loadoutAudit } : {}),
      ...(parsed.spawns ? { spawns: parsed.spawns } : {}),
      ...(parsed.primerTelemetry ? { primerTelemetry: parsed.primerTelemetry } : {}),
      deaths: parsed.deaths,
      ...(ocr ? { ocr } : {}),
      logFile: logSizeBytes > 0 ? `${run.id}.log.gz` : null,
      logSizeBytes,
      endReason,
      source: "live",
    };
  },
  describe: (record) =>
    `${record.role} ${record.mode} ${record.outcome}, ` +
    `${record.durationSec.toFixed(1)}s, end=${record.endReason}`,
  sameTarget: (a, b) => a.node === b.node,
  richness: (record) => (record.role === "HOST" ? 2 : 0) + (record.spawns ? 1 : 0),
  adoptAnnotations(winner, loser) {
    if (!winner.endoStyle && loser.endoStyle) winner.endoStyle = loser.endoStyle;
    if (!loser.ocr) return;
    const next = { ...(winner.ocr ?? {}) };
    if (next.endoTotal === undefined && loser.ocr.endoTotal !== undefined) {
      next.endoTotal = loser.ocr.endoTotal;
      if (loser.ocr.endoSource) next.endoSource = loser.ocr.endoSource;
    }
    if (next.modifier === undefined && loser.ocr.modifier !== undefined) {
      next.modifier = loser.ocr.modifier;
      if (loser.ocr.modifierSource) next.modifierSource = loser.ocr.modifierSource;
    }
    if (Object.keys(next).length > 0) winner.ocr = next;
  },
});

export const processArenaEndoLine = tracker.processLine;
export const setArenaEndoTrackingEnabled = tracker.setTrackingEnabled;

export function notifyArenaEndoEeLogReset(): void {
  _pendingOcrModifier = null;
  _pendingOcrEndo = null;
  tracker.notifyEeLogReset();
}

export function shutdownArenaEndoTracker(): void {
  _pendingOcrModifier = null;
  _pendingOcrEndo = null;
  tracker.shutdown();
}

export function setArenaEndoCallbacks(cbs: {
  onRunSaved?: ((run: ArenaEndoRunRecord) => void) | null;
}): void {
  const forwarded: Parameters<typeof tracker.setCallbacks>[0] = {};
  if ("onRunSaved" in cbs) forwarded.onRunSaved = cbs.onRunSaved;
  tracker.setCallbacks(forwarded);
}

export function setArenaEndoAnnotations(
  id: string,
  patch: ArenaEndoAnnotationPatch,
): ArenaEndoRunRecord | null {
  return tracker.updateRun(id, (run) => {
    const next = { ...(run.ocr ?? {}) };
    if ("endoTotal" in patch) {
      if (patch.endoTotal === null || patch.endoTotal === undefined) {
        delete next.endoTotal;
        delete next.endoSource;
      } else {
        next.endoTotal = patch.endoTotal;
        next.endoSource = "player";
      }
    }
    if ("modifier" in patch) {
      if (patch.modifier === null || patch.modifier === undefined || patch.modifier === "UNKNOWN") {
        delete next.modifier;
        delete next.modifierSource;
      } else {
        next.modifier = patch.modifier;
        next.modifierSource = "player";
      }
    }
    if (Object.keys(next).length > 0) run.ocr = next;
    else delete run.ocr;
    if ("endoStyle" in patch) {
      const trimmed = patch.endoStyle?.trim();
      if (!trimmed) delete run.endoStyle;
      else run.endoStyle = trimmed;
    }
  });
}

export const initArenaEndoTracker = tracker.init;
export const getArenaEndoRuns = tracker.getRuns;
export const awaitPendingArenaEndoSaves = tracker.awaitPendingSaves;
export const getArenaEndoDiskUsageBytes = tracker.getDiskUsageBytes;
export const setArenaEndoRunTags = tracker.setRunTags;
export const setArenaEndoRunNotes = tracker.setRunNotes;
export const deleteArenaEndoRunLog = tracker.deleteRunLog;
export const deleteArenaEndoRun = tracker.deleteRun;
export const addImportedArenaEndoRunFromFile = tracker.addImportedRunFromFile;
export const getArenaEndoRunLogPath = tracker.getRunLogPath;
