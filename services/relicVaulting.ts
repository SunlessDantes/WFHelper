import type { WfcdItem } from "./bundledGameData";

type RelicVaultFields = Pick<WfcdItem, "drops"> & { dropCount?: number };

// A relic is vaulted when it drops nowhere. The drop table is the source of truth: against the
// live table, @wfcd/items 1.1276.58 lists drops correctly for all 840 relics, but its vaulted
// flag is wrong for 56 of them, in both directions (Lith C15 flagged unvaulted with no drops,
// Lith A14 flagged vaulted while it drops). WFCD omits `drops` when a relic has none.
export function isRelicVaulted(relic: RelicVaultFields): boolean {
  const drops = relic.dropCount ?? relic.drops?.length ?? 0;
  return drops === 0;
}
