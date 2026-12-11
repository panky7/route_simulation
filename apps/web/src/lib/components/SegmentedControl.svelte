<script module lang="ts">
  export interface SegmentOption {
    value: string;
    label: string;
    disabled?: boolean;
  }
</script>

<script lang="ts">
  interface Props {
    options: readonly SegmentOption[];
    value?: string;
    ariaLabel: string;
    onchange?: (value: string) => void;
    class?: string;
  }

  let {
    options,
    value = $bindable(""),
    ariaLabel,
    onchange,
    class: className = "",
  }: Props = $props();

  let buttonEls: Array<HTMLButtonElement | undefined> = $state([]);

  function selectOption(nextValue: string): void {
    if (nextValue === value) return;
    value = nextValue;
    onchange?.(nextValue);
  }

  function handleKeydown(event: KeyboardEvent, index: number): void {
    const enabledIndices = options
      .map((opt, idx) => (opt.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);

    if (enabledIndices.length === 0) return;

    const currentPos = enabledIndices.indexOf(index);
    let targetIndex: number | undefined;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      targetIndex = enabledIndices[(currentPos + 1) % enabledIndices.length];
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      targetIndex =
        enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === "Home") {
      event.preventDefault();
      targetIndex = enabledIndices[0];
    } else if (event.key === "End") {
      event.preventDefault();
      targetIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (targetIndex !== undefined) {
      const target = options[targetIndex];
      if (target) {
        selectOption(target.value);
        buttonEls[targetIndex]?.focus();
      }
    }
  }
</script>

<div class="segmented {className}" role="radiogroup" aria-label={ariaLabel}>
  {#each options as option, i (option.value)}
    {@const isSelected = option.value === value}
    <button
      bind:this={buttonEls[i]}
      type="button"
      role="radio"
      aria-checked={isSelected}
      tabindex={isSelected ? 0 : -1}
      disabled={option.disabled}
      class="segmented__item {isSelected ? 'segmented__item--selected' : ''}"
      onclick={() => selectOption(option.value)}
      onkeydown={(e) => handleKeydown(e, i)}
    >
      {option.label}
    </button>
  {/each}
</div>

<style>
  .segmented {
    display: inline-flex;
    align-items: stretch;
    width: 100%;
    padding: 3px;
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    gap: 2px;
  }

  .segmented__item {
    flex: 1 1 0;
    min-height: calc(var(--touch-target) - 6px);
    padding: var(--s-2) var(--s-3);
    border: 0;
    border-radius: calc(var(--r-control) - 2px);
    background-color: transparent;
    color: var(--c-slate);
    font: var(--t-small);
    font-weight: 500;
    cursor: pointer;
    text-align: center;
    white-space: nowrap;
  }

  .segmented__item:hover:not(:disabled):not(.segmented__item--selected) {
    background-color: var(--c-stone);
  }

  .segmented__item--selected {
    background-color: var(--c-slate);
    color: var(--c-paper);
  }

  .segmented__item:disabled {
    color: var(--c-slate-3);
    cursor: not-allowed;
  }
</style>
