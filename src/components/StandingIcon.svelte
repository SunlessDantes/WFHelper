<!-- The in-game standing banner: a hanging flag with the syndicate emblem cut
     out of it, so it reads on any background in the current text colour. -->
<script lang="ts">
  interface Props {
    class?: string;
  }

  let { class: className = "h-[1.15em] w-[1.15em] shrink-0" }: Props = $props();
  const uid = $props.id();
  const maskId = `standing-icon-cutout-${uid}`;
</script>

<svg class={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <mask id={maskId}>
    <rect width="16" height="16" fill="white" />
    <path
      d="M8 3.9l2.25 1.3v2.6L8 9.1 5.75 7.8V5.2z"
      fill="none"
      stroke="black"
      stroke-width="1.1"
      stroke-linejoin="round"
    />
    <circle cx="8" cy="6.5" r="0.9" fill="black" />
  </mask>
  <rect x="3" y="1" width="10" height="1.2" rx="0.4" />
  <path d="M4 2.6h8v12.2L8 12.3l-4 2.5z" mask="url(#{maskId})" />
</svg>
