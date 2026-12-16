import type { WfcdItem } from "./bundledGameData";

type RelicVaultFields = Pick<WfcdItem, "vaulted" | "drops"> & { dropCount?: number };

function dropCountOf(relic: RelicVaultFields): number {
  return relic.dropCount ?? relic.drops?.length ?? 0;
}

// True when the source lists drops for at least one relic. A release that lost every drop list
// must not read as "every relic is vaulted".
export function hasRelicDropData(relics: Iterable<RelicVaultFields>): boolean {
  for (const relic of relics) {
    if (dropCountOf(relic) > 0) return true;
  }
  return false;
}

// With drop data, a relic is vaulted when it drops nowhere: against the live table, @wfcd/items
// 1.1276.58 lists drops correctly for all 840 relics, but its vaulted flag is wrong for 56 of
// them, in both directions (Lith C15 flagged unvaulted with no drops, Lith A14 flagged vaulted
// while it drops). WFCD omits `drops` when a relic has none. Without any drop data, the flag is
// the only signal left.
export function isRelicVaulted(relic: RelicVaultFields, sourceHasDrops: boolean): boolean {
  if (!sourceHasDrops) return Boolean(relic.vaulted);
  return dropCountOf(relic) === 0;
}
