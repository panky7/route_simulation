<script module lang="ts">
  export type SignPanelVariant = "public-title" | "date-chip" | "marker";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    variant?: SignPanelVariant;
    class?: string;
    children: Snippet;
  }

  const { variant = "public-title", class: className = "", children }: Props = $props();
</script>

{#if variant === "public-title"}
  <div class="sign-panel sign-panel--public-title {className}">
    <div class="sign-panel__inner">
      {@render children()}
    </div>
  </div>
{:else if variant === "date-chip"}
  <span class="sign-panel sign-panel--date-chip {className}">
    <span class="sign-panel__inner">
      {@render children()}
    </span>
  </span>
{:else}
  <span class="sign-panel sign-panel--marker {className}">
    <span class="sign-panel__inner">
      {@render children()}
    </span>
  </span>
{/if}

<style>
  /* Yellow #FFC400 surface, 3 px #1E2A36 inner border inset 4 px, 6 px radius (design.md §6) */
  .sign-panel {
    position: relative;
    background-color: var(--c-yellow);
    color: var(--c-slate);
    border-radius: var(--r-sign);
  }

  .sign-panel::before {
    content: "";
    position: absolute;
    inset: 4px;
    border: 3px solid var(--c-slate);
    border-radius: 3px;
    pointer-events: none;
  }

  .sign-panel--public-title {
    display: block;
    width: 100%;
    padding: var(--s-6);
  }

  .sign-panel--public-title .sign-panel__inner {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .sign-panel--date-chip {
    display: inline-flex;
    align-items: center;
    padding: 10px 14px;
  }

  .sign-panel--date-chip .sign-panel__inner {
    font-family: var(--font-display);
    font-size: var(--t-small-size);
    line-height: var(--t-street-lh);
    font-weight: 700;
    font-stretch: 100%;
    font-variation-settings:
      "wght" 700,
      "wdth" 100;
    white-space: nowrap;
  }

  .sign-panel--marker {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    min-height: 32px;
    padding: 8px 10px;
  }

  .sign-panel--marker .sign-panel__inner {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-1);
    font-family: var(--font-display);
    font-size: var(--t-small-size);
    line-height: 1;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
</style>
