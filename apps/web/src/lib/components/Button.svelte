<script module lang="ts">
  export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    variant?: ButtonVariant;
    type?: "button" | "submit" | "reset";
    disabled?: boolean;
    fullWidth?: boolean;
    ariaLabel?: string;
    ariaPressed?: boolean;
    title?: string;
    class?: string;
    onclick?: (event: MouseEvent) => void;
    children: Snippet;
  }

  const {
    variant = "secondary",
    type = "button",
    disabled = false,
    fullWidth = false,
    ariaLabel,
    ariaPressed,
    title,
    class: className = "",
    onclick,
    children,
  }: Props = $props();
</script>

<button
  {type}
  {disabled}
  {title}
  aria-label={ariaLabel}
  aria-pressed={ariaPressed}
  class="btn btn--{variant} {fullWidth ? 'btn--full' : ''} {className}"
  {onclick}
>
  {@render children()}
</button>

<style>
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s-2);
    min-height: var(--touch-target);
    padding: 0 var(--s-4);
    border-radius: var(--r-control);
    border: 1.5px solid transparent;
    font: var(--t-body);
    line-height: 1.2;
    text-align: center;
    text-decoration: none;
    cursor: pointer;
    user-select: none;
    white-space: nowrap;
  }

  .btn--full {
    width: 100%;
  }

  /* Primary: yellow background, slate text, 44 px high, Archivo wdth 100 wght 650 16 px */
  .btn--primary {
    height: var(--touch-target);
    background-color: var(--c-yellow);
    color: var(--c-slate);
    border-color: transparent;
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 650;
    font-stretch: 100%;
    font-variation-settings:
      "wght" 650,
      "wdth" 100;
  }

  .btn--primary:hover:not(:disabled) {
    background-color: #eab400;
  }

  .btn--primary:active:not(:disabled) {
    background-color: #dba800;
  }

  /* Secondary: paper background, 1.5 px slate border */
  .btn--secondary {
    background-color: var(--c-paper);
    color: var(--c-slate);
    border-color: var(--c-slate);
  }

  .btn--secondary:hover:not(:disabled) {
    background-color: var(--c-stone);
  }

  /* Quiet: text only, river blue, underline on hover */
  .btn--quiet {
    background-color: transparent;
    color: var(--c-river);
    border-color: transparent;
    padding: 0 var(--s-2);
    text-underline-offset: 0.2em;
    text-decoration-thickness: 1.5px;
  }

  .btn--quiet:hover:not(:disabled) {
    text-decoration: underline;
  }

  /* Danger: paper background, red border and red text */
  .btn--danger {
    background-color: var(--c-paper);
    color: var(--c-red);
    border-color: var(--c-red);
  }

  .btn--danger:hover:not(:disabled) {
    background-color: #fdf2f4;
  }

  .btn:disabled {
    cursor: not-allowed;
    color: var(--c-slate-3);
    background-color: var(--c-paper);
    border-color: var(--c-line);
    text-decoration: none;
  }

  .btn--quiet:disabled {
    background-color: transparent;
    border-color: transparent;
  }
</style>
