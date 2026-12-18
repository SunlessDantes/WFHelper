import type { SyndicateWikiEntry } from "../../../config/shared/syndicateWikiTypes.js";
import type { RawInventoryData } from "../../types/inventory.js";
import { dailyCapInfo } from "./detail.js";
import { affiliationOf } from "./rankup.js";

export interface StandingTodayRow {
  /** The syndicate tag, or "aligned" for the six that share one pool. */
  key: string;
  names: string[];
  shared: boolean;
  earned: number;
  cap: number;
}

/**
 * Standing earned since the daily reset for every syndicate the player has
 * joined or set a rank goal for, read through the Syndicates tab's own
 * `dailyCapInfo`. The aligned six share one pool, so they come back as one row.
 */
export function standingToday(
  entries: readonly SyndicateWikiEntry[],
  inv: RawInventoryData | null,
  nowMs: number,
  mtime: number | null,
  goals: Readonly<Record<string, number>>,
): StandingTodayRow[] {
  if (!inv) return [];
  let aligned: StandingTodayRow | null = null;
  const own: StandingTodayRow[] = [];
  for (const entry of entries) {
    if (!affiliationOf(inv, entry.tag) && !(entry.tag in goals)) continue;
    const info = dailyCapInfo(entry, inv, nowMs, mtime);
    if (!info || info.cap === null || info.remaining === null) continue;
    const earned = Math.max(0, info.cap - info.remaining);
    if (!info.shared) {
      own.push({ key: entry.tag, names: [entry.name], shared: false, earned, cap: info.cap });
    } else if (aligned) {
      aligned.names.push(entry.name);
    } else {
      aligned = { key: "aligned", names: [entry.name], shared: true, earned, cap: info.cap };
    }
  }
  return aligned ? [aligned, ...own] : own;
}
