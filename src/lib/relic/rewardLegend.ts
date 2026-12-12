import type { MessageKey } from "../i18n.js";
import type { RewardMark } from "./rewardNeed.js";

export interface RewardLegendEntry {
  /** The mark a reward icon carries; null is the plain, unhighlighted icon. */
  mark: RewardMark;
  labelKey: MessageKey;
  titleKey: MessageKey;
}

/** One entry per outcome of `rewardMark`, in the order the key reads. */
export const REWARD_LEGEND: readonly RewardLegendEntry[] = [
  {
    mark: "held",
    labelKey: "relics.rewardLegend.held",
    titleKey: "relics.rewardLegend.heldTitle",
  },
  {
    mark: "notNeeded",
    labelKey: "relics.rewardLegend.notNeeded",
    titleKey: "relics.rewardLegend.notNeededTitle",
  },
  {
    mark: null,
    labelKey: "relics.rewardLegend.needed",
    titleKey: "relics.rewardLegend.neededTitle",
  },
];

/** Marks only come from the account's inventory; without one every icon is plain
 *  and a key for the highlights would describe something the cards never show. */
export function showRewardLegend(hasInventory: boolean): boolean {
  return hasInventory;
}
