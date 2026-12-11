<script lang="ts">
  import { t, type EventStatus } from "$lib/i18n/index.js";

  interface Props {
    status: EventStatus;
    class?: string;
  }

  const { status, class: className = "" }: Props = $props();
  const label = $derived(t(`status.${status}`));
</script>

<span class="status-badge status-badge--{status} {className}">
  {#if status === "annule"}
    <svg
      class="status-badge__dot-svg"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
    >
      <circle cx="6" cy="6" r="4.5" fill="var(--c-red)" />
      <line
        x1="2"
        y1="10"
        x2="10"
        y2="2"
        stroke="var(--c-paper)"
        stroke-width="1.75"
        stroke-linecap="round"
      />
    </svg>
  {:else}
    <span class="status-badge__dot status-badge__dot--{status}" aria-hidden="true"></span>
  {/if}
  <span class="status-badge__label">{label}</span>
</span>

<style>
  .status-badge {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    font: var(--t-small);
    color: var(--c-slate);
    white-space: nowrap;
  }

  .status-badge__dot {
    position: relative;
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .status-badge__dot-svg {
    display: inline-block;
    flex-shrink: 0;
  }

  /* Brouillon & Terminé: slate-3 */
  .status-badge__dot--brouillon,
  .status-badge__dot--termine {
    background-color: var(--c-slate-3);
  }

  /* À valider: yellow dot with slate ring */
  .status-badge__dot--a_valider {
    background-color: var(--c-yellow);
    border: 1.5px solid var(--c-slate);
  }

  /* Validé: green */
  .status-badge__dot--valide {
    background-color: var(--c-green);
  }

  /* Publié: red static dot; En cours: red pulse dot only for En cours */
  .status-badge__dot--publie,
  .status-badge__dot--en_cours {
    background-color: var(--c-red);
  }

  .status-badge__dot--en_cours::after {
    content: "";
    position: absolute;
    inset: -3px;
    border-radius: 50%;
    border: 2px solid var(--c-red);
    opacity: 0.6;
    animation: status-pulse 1.8s var(--ease-out) infinite;
  }

  @keyframes status-pulse {
    0% {
      transform: scale(0.85);
      opacity: 0.7;
    }
    70% {
      transform: scale(1.45);
      opacity: 0;
    }
    100% {
      transform: scale(1.45);
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .status-badge__dot--en_cours::after {
      animation: none;
      transform: scale(1.1);
      opacity: 0.45;
    }
  }
</style>
