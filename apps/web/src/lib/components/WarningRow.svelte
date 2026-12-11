<script module lang="ts">
  export type WarningSeverity = "blocking" | "check";
</script>

<script lang="ts">
  import { t } from "$lib/i18n/index.js";
  import Button from "./Button.svelte";

  interface Props {
    severity: WarningSeverity;
    title: string;
    description?: string;
    checked?: boolean;
    comment?: string;
    showCheckControls?: boolean;
    onShowOnMap?: () => void;
    onCheckChange?: (checked: boolean) => void;
    onCommentChange?: (comment: string) => void;
    class?: string;
  }

  let {
    severity,
    title,
    description,
    checked = $bindable(false),
    comment = $bindable(""),
    showCheckControls,
    onShowOnMap,
    onCheckChange,
    onCommentChange,
    class: className = "",
  }: Props = $props();

  const uid = $props.id();
  const checkboxId = `${uid}-check`;
  const commentId = `${uid}-comment`;

  // Blocking warnings cannot be acknowledged (REQ-IMP-09)
  const canAcknowledge = $derived(
    severity === "check" && (showCheckControls === undefined ? true : showCheckControls),
  );

  function handleCheckInput(event: Event): void {
    const target = event.currentTarget as HTMLInputElement;
    checked = target.checked;
    onCheckChange?.(checked);
  }

  function handleCommentInput(event: Event): void {
    const target = event.currentTarget as HTMLInputElement;
    comment = target.value;
    onCommentChange?.(comment);
  }
</script>

<div class="warning-row warning-row--{severity} {className}">
  <div class="warning-row__body">
    <p class="warning-row__title">{title}</p>
    {#if description}
      <p class="warning-row__desc t-small">{description}</p>
    {/if}
  </div>

  {#if canAcknowledge}
    <div class="warning-row__ack">
      <label class="warning-row__check-label" for={checkboxId}>
        <input
          id={checkboxId}
          type="checkbox"
          class="warning-row__checkbox"
          {checked}
          onchange={handleCheckInput}
        />
        <span>{t("alert.checked")}</span>
      </label>

      <div class="warning-row__comment-field">
        <label class="warning-row__comment-label t-small" for={commentId}>
          {t("alert.comment")}
        </label>
        <input
          id={commentId}
          type="text"
          class="warning-row__comment-input"
          value={comment}
          oninput={handleCommentInput}
        />
      </div>
    </div>
  {/if}

  {#if onShowOnMap}
    <div class="warning-row__actions">
      <Button variant="quiet" onclick={onShowOnMap}>
        {t("alert.show")}
      </Button>
    </div>
  {/if}
</div>

<style>
  .warning-row {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-3) var(--s-3) var(--s-4);
    background-color: var(--c-paper);
    border-bottom: 1px solid var(--c-line);
    border-left: 4px solid var(--c-yellow);
    border-radius: var(--r-none);
  }

  .warning-row--blocking {
    border-left-color: var(--c-red);
  }

  .warning-row--check {
    border-left-color: var(--c-yellow);
  }

  .warning-row__body {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .warning-row__title {
    font: var(--t-body);
    font-weight: 500;
    color: var(--c-slate);
  }

  .warning-row--blocking .warning-row__title {
    color: var(--c-red);
  }

  .warning-row__desc {
    color: var(--c-slate-2);
  }

  .warning-row__ack {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    padding-top: var(--s-1);
  }

  .warning-row__check-label {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    min-height: var(--touch-target);
    cursor: pointer;
    font: var(--t-small);
    color: var(--c-slate);
    align-self: flex-start;
  }

  .warning-row__checkbox {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--c-slate);
    cursor: pointer;
  }

  .warning-row__comment-field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .warning-row__comment-label {
    color: var(--c-slate-2);
  }

  .warning-row__comment-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-small);
  }

  .warning-row__actions {
    display: flex;
    justify-content: flex-start;
    margin-left: calc(-1 * var(--s-2));
  }
</style>
