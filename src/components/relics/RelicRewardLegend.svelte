<script lang="ts">
  import { tr } from "../../lib/i18n.js";
  import { REWARD_LEGEND } from "../../lib/relic/rewardLegend.js";
  import RewardMarkSwatch from "./RewardMarkSwatch.svelte";
</script>

<ul
  class="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 pb-1 pt-1.5 text-xs text-text-muted"
  aria-label={$tr("relics.rewardLegend.label")}
  data-tour="relic-reward-legend"
  data-relic-reward-legend
>
  {#each REWARD_LEGEND as entry (entry.labelKey)}
    <li
      class="inline-flex items-center gap-1.5"
      title={$tr(entry.titleKey)}
      data-reward-legend-mark={entry.mark ?? "needed"}
    >
      <RewardMarkSwatch mark={entry.mark} size="key" />
      <span>{$tr(entry.labelKey)}</span>
    </li>
  {/each}
</ul>
