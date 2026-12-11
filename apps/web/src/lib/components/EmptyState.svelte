<script lang="ts">
  import Button, { type ButtonVariant } from "./Button.svelte";

  interface Props {
    message: string;
    actionLabel?: string;
    actionVariant?: ButtonVariant;
    onAction?: () => void;
    class?: string;
  }

  const {
    message,
    actionLabel,
    actionVariant = "secondary",
    onAction,
    class: className = "",
  }: Props = $props();
</script>

<div class="empty-state {className}">
  <p class="empty-state__message">{message}</p>
  {#if actionLabel && onAction}
    <div class="empty-state__action">
      <Button variant={actionVariant} onclick={onAction}>
        {actionLabel}
      </Button>
    </div>
  {/if}
</div>

<style>
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-4);
    padding: var(--s-6) var(--s-4);
  }

  .empty-state__message {
    font: var(--t-body);
    color: var(--c-slate-2);
  }

  .empty-state__action {
    display: flex;
    align-items: center;
  }
</style>
