<script lang="ts">
  interface Props {
    message: string | null;
    durationMs?: number;
    actionLabel?: string;
    onAction?: () => void;
    onDismiss?: () => void;
    inline?: boolean;
    class?: string;
  }

  const {
    message,
    durationMs = 4000,
    actionLabel,
    onAction,
    onDismiss,
    inline = false,
    class: className = "",
  }: Props = $props();

  $effect(() => {
    if (!message || durationMs <= 0 || !onDismiss) return;
    const timer = setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => clearTimeout(timer);
  });
</script>

<div
  class="toast-region {inline ? 'toast-region--inline' : 'toast-region--fixed'} {className}"
  role="status"
  aria-live="polite"
  aria-atomic="true"
>
  {#if message}
    <div class="toast">
      <span class="toast__message">{message}</span>
      {#if actionLabel && onAction}
        <button type="button" class="toast__action" onclick={onAction}>
          {actionLabel}
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .toast-region--fixed {
    position: fixed;
    left: var(--s-4);
    bottom: var(--s-4);
    z-index: 50;
    pointer-events: none;
  }

  .toast-region--inline {
    display: inline-block;
  }

  .toast {
    display: inline-flex;
    align-items: center;
    gap: var(--s-4);
    max-width: min(420px, calc(100vw - var(--s-8)));
    min-height: var(--touch-target);
    padding: var(--s-3) var(--s-4);
    background-color: var(--c-slate);
    color: var(--c-paper);
    border-radius: var(--r-control);
    box-shadow: var(--shadow-float);
    font: var(--t-small);
    pointer-events: auto;
  }

  .toast__message {
    color: var(--c-paper);
  }

  .toast__action {
    flex-shrink: 0;
    min-height: 32px;
    padding: var(--s-1) var(--s-2);
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--c-paper);
    font: var(--t-small);
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }

  .toast__action:focus-visible {
    outline: var(--focus-ring-width) solid var(--c-paper);
    outline-offset: 2px;
    box-shadow: none;
  }
</style>
