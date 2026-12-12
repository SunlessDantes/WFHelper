import { isClientRun } from "../../../config/shared/arbiTypes.js";
import type { ArbiRunRecord } from "../../types/ipc.js";

export { isClientRun };

/** Stands in for any number only the host's log can supply. Same dash the
 * list already uses for a missing Vitus value. */
const ARBI_HOST_ONLY_PLACEHOLDER = "–";

/** A drone or enemy count, or the placeholder when the player was not the host. */
export function arbiHostCount(run: ArbiRunRecord, value: number): string {
  return isClientRun(run) ? ARBI_HOST_ONLY_PLACEHOLDER : value.toLocaleString();
}

type ArbiKpiKey = "drones" | "enemies" | "kpd" | "duration" | "interval" | "vpm" | "vitus";

/** Summary tiles for the run detail, in display order. A client run keeps only
 * what its own log measured, so it gets no tile that would read as zero; the Vitus the
 * player typed in is theirs and adds a total and, with a duration, a rate. */
export function arbiKpiKeys(run: ArbiRunRecord): ArbiKpiKey[] {
  if (isClientRun(run)) {
    if (run.vitusActual === null) return ["duration"];
    return run.durationSec > 0 ? ["duration", "vitus", "vpm"] : ["duration", "vitus"];
  }
  return run.stats
    ? ["drones", "enemies", "kpd", "duration", "interval", "vpm"]
    : ["drones", "enemies", "duration"];
}

/** Which blocks of the run detail apply. */
export function arbiDetailSections(run: ArbiRunRecord): {
  /** Charts and panels built from the host's enemy-spawn lines. */
  charts: boolean;
  /** The note that counts come from the game log. */
  confidence: boolean;
  /** The note explaining why the host-only blocks are missing. */
  clientNotice: boolean;
  /** The panel where the player records the Vitus the run earned. A client run has
   * no model to compare it with, but its total still feeds the list, the filter and Compare. */
  vitusEntry: boolean;
} {
  const client = isClientRun(run);
  return {
    charts: !client && run.stats !== null,
    confidence: !client,
    clientNotice: client,
    vitusEntry: client || run.stats !== null,
  };
}
