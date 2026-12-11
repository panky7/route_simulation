<script module lang="ts">
  export const DOMAIN_ICONS = [
    "barrier",
    "detour-arrow",
    "heavy-vehicle",
    "bus",
    "fire-engine",
    "school",
    "ehpad",
    "health-cross",
  ] as const;

  export type DomainIconName = (typeof DOMAIN_ICONS)[number];
</script>

<script lang="ts">
  interface Props {
    name: DomainIconName;
    size?: number;
    label?: string;
    class?: string;
  }

  const { name, size = 20, label, class: className = "" }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 20 20"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
  class="domain-icon {className}"
>
  {#if name === "barrier"}
    <rect x="2" y="5" width="16" height="5" rx="1" />
    <line x1="6" y1="5" x2="9" y2="10" />
    <line x1="11" y1="5" x2="14" y2="10" />
    <line x1="5" y1="10" x2="5" y2="17" />
    <line x1="15" y1="10" x2="15" y2="17" />
    <line x1="3" y1="17" x2="7" y2="17" />
    <line x1="13" y1="17" x2="17" y2="17" />
  {:else if name === "detour-arrow"}
    <path d="M4 16V10.5C4 9.1 5.1 8 6.5 8H16" />
    <polyline points="12 4 16 8 12 12" />
  {:else if name === "heavy-vehicle"}
    <rect x="2" y="5" width="10" height="8" rx="1" />
    <path d="M12 8H15.5L18 10.5V13H12V8Z" />
    <circle cx="5.5" cy="14.5" r="1.75" />
    <circle cx="14.5" cy="14.5" r="1.75" />
  {:else if name === "bus"}
    <rect x="3" y="3.5" width="14" height="11" rx="2" />
    <line x1="3" y1="10" x2="17" y2="10" />
    <line x1="6" y1="14.5" x2="6" y2="17" />
    <line x1="14" y1="14.5" x2="14" y2="17" />
    <circle cx="6.25" cy="12.25" r="0.75" fill="currentColor" stroke="none" />
    <circle cx="13.75" cy="12.25" r="0.75" fill="currentColor" stroke="none" />
  {:else if name === "fire-engine"}
    <rect x="2" y="7" width="10" height="6.5" rx="1" />
    <path d="M12 8.5H15.5L18 11V13.5H12V8.5Z" />
    <line x1="4" y1="4.5" x2="11" y2="4.5" />
    <line x1="14" y1="6" x2="14" y2="8.5" />
    <circle cx="5.5" cy="15" r="1.75" />
    <circle cx="14.5" cy="15" r="1.75" />
  {:else if name === "school"}
    <path d="M2.5 9L10 3.5L17.5 9" />
    <path d="M4.5 8V17H15.5V8" />
    <path d="M8.25 17V12.5H11.75V17" />
    <circle cx="10" cy="8.75" r="1.25" />
  {:else if name === "ehpad"}
    <path d="M2.5 9.5L10 3.5L17.5 9.5" />
    <path d="M4.5 8.5V17H15.5V8.5" />
    <line x1="10" y1="9.5" x2="10" y2="14.5" />
    <line x1="7.5" y1="12" x2="12.5" y2="12" />
  {:else if name === "health-cross"}
    <path d="M7.5 3H12.5V7.5H17V12.5H12.5V17H7.5V12.5H3V7.5H7.5V3Z" />
  {/if}
</svg>

<style>
  .domain-icon {
    display: inline-block;
    flex-shrink: 0;
    color: var(--c-slate);
    vertical-align: middle;
  }
</style>
