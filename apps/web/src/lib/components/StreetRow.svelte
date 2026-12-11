<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    streetName: string;
    windowText?: string;
    exceptionsText?: string;
    selected?: boolean;
    onclick?: () => void;
    actions?: Snippet;
    class?: string;
  }

  const {
    streetName,
    windowText,
    exceptionsText,
    selected = false,
    onclick,
    actions,
    class: className = "",
  }: Props = $props();

  const metaLine = $derived(
    [windowText, exceptionsText]
      .filter((part) => Boolean(part && part.trim().length > 0))
      .join(" · "),
  );
</script>

<div class="street-row {selected ? 'street-row--selected' : ''} {className}">
  {#if onclick}
    <button type="button" class="street-row__trigger" aria-pressed={selected} {onclick}>
      <span class="street-row__name t-street">{streetName}</span>
      {#if metaLine}
        <span class="street-row__meta t-small">{metaLine}</span>
      {/if}
    </button>
  {:else}
    <div class="street-row__static">
      <span class="street-row__name t-street">{streetName}</span>
      {#if metaLine}
        <span class="street-row__meta t-small">{metaLine}</span>
      {/if}
    </div>
  {/if}

  {#if actions}
    <div class="street-row__actions">
      {@render actions()}
    </div>
  {/if}
</div>

<style>
  .street-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    border-bottom: 1px solid var(--c-line);
    border-radius: var(--r-none);
    background-color: var(--c-paper);
  }

  .street-row--selected {
    box-shadow: inset 3px 0 0 var(--c-river);
    background-color: var(--c-stone);
  }

  .street-row__trigger,
  .street-row__static {
    flex: 1 1 auto;
    min-width: 0;
    min-height: var(--touch-target);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    padding: var(--s-3) var(--s-3);
    text-align: left;
  }

  .street-row__trigger {
    border: 0;
    background: transparent;
    cursor: pointer;
  }

  .street-row__name {
    color: var(--c-slate);
    overflow-wrap: anywhere;
  }

  .street-row__meta {
    color: var(--c-slate-2);
  }

  .street-row__actions {
    flex: 0 0 auto;
    padding-right: var(--s-2);
  }
</style>
