<script lang="ts">
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import { Button, StatusBadge, Toast, TopBar } from "$lib/components/index.js";
  import { formatAddedTimeFr, formatDateRangeFr, t, type EventStatus } from "$lib/i18n/index.js";

  interface ValidationDetail {
    id: string;
    slug: string;
    name: string;
    startsAt: string;
    endsAt: string;
    status: EventStatus;
    version: number;
    authorName: string;
    closedStreets: string[];
    closuresCount: number;
    detoursCount: number;
    maxDeltaS: number;
    blockingAlertsCount: number;
    verifiedAlertsCount: number;
    signsCount: number;
    staticMapSvg: string;
  }

  interface Props {
    data: {
      user: { id: string; name: string; email: string; role: string } | null;
      csrfToken: string | null;
      canApprove: boolean;
      detail: ValidationDetail | null;
    };
  }

  const { data }: Props = $props();
  const eventId = $derived(page.params.id ?? "demo");

  const initial = $derived(data.detail);
  let status = $state<EventStatus>("a_valider");
  let version = $state(1);

  $effect(() => {
    status = initial?.status ?? "a_valider";
    version = initial?.version ?? 1;
  });

  const eventName = $derived(initial?.name ?? "Brocante de printemps");
  const startsAt = $derived(initial?.startsAt ?? "2027-06-12T04:00:00Z");
  const endsAt = $derived(initial?.endsAt ?? "2027-06-12T17:00:00Z");
  const authorName = $derived(initial?.authorName ?? "");
  const closedStreets = $derived(initial?.closedStreets ?? []);
  const closuresCount = $derived(initial?.closuresCount ?? 2);
  const detoursCount = $derived(initial?.detoursCount ?? 3);
  const maxDeltaS = $derived(initial?.maxDeltaS ?? 180);
  const blockingAlertsCount = $derived(initial?.blockingAlertsCount ?? 0);
  const verifiedAlertsCount = $derived(initial?.verifiedAlertsCount ?? 2);
  const signsCount = $derived(initial?.signsCount ?? 9);
  const staticMapSvg = $derived(initial?.staticMapSvg ?? null);

  let showReturnBox = $state(false);
  let returnComment = $state("");
  let submitting = $state(false);
  let errorMessage = $state<string | null>(null);
  let toastMessage = $state<string | null>(null);

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (data.csrfToken) {
      headers["x-csrf-token"] = data.csrfToken;
    }
    return headers;
  }

  async function handleApprove(): Promise<void> {
    if (submitting) return;
    submitting = true;
    errorMessage = null;
    try {
      if (eventId !== "demo") {
        const response = await fetch(`/api/events/${encodeURIComponent(eventId)}/transition`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ to: "valide", expectedVersion: version }),
        });
        if (!response.ok) {
          const err = (await response.json().catch(() => ({}))) as { message?: string };
          errorMessage = err.message ?? t("alert.cannotSend");
          return;
        }
        const updated = (await response.json().catch(() => ({}))) as {
          event?: { version: number; status: EventStatus };
        };
        if (updated.event) {
          version = updated.event.version;
          status = updated.event.status;
        } else {
          status = "valide";
        }
      } else {
        status = "valide";
      }
      toastMessage = t("wf.approved");
    } finally {
      submitting = false;
    }
  }

  async function handleReturn(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!returnComment.trim() || submitting) return;
    submitting = true;
    errorMessage = null;
    try {
      if (eventId !== "demo") {
        const response = await fetch(`/api/events/${encodeURIComponent(eventId)}/transition`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            to: "brouillon",
            comment: returnComment.trim(),
            expectedVersion: version,
          }),
        });
        if (!response.ok) {
          const err = (await response.json().catch(() => ({}))) as { message?: string };
          errorMessage = err.message ?? t("wf.return.label");
          return;
        }
        const updated = (await response.json().catch(() => ({}))) as {
          event?: { version: number; status: EventStatus };
        };
        if (updated.event) {
          version = updated.event.version;
          status = updated.event.status;
        } else {
          status = "brouillon";
        }
      } else {
        status = "brouillon";
      }
      showReturnBox = false;
      toastMessage = t("wf.returned", { name: authorName || t("pub.org") });
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:head>
  <title>{eventName} — {t("wf.approve")} — {t("app.name")}</title>
</svelte:head>

<div class="val-page">
  <TopBar activeNav="events" userName={data.user?.name} />

  <main class="val-main">
    <a class="val-back t-small" href={resolve("/(staff)/app/evenements/[id]", { id: eventId })}>
      ← {t("event.back")}
    </a>

    <header class="val-header">
      <div>
        <h1 class="t-h1">{eventName}</h1>
        <p class="t-body val-meta">
          {formatDateRangeFr(startsAt, endsAt)}{#if authorName} · {authorName}{/if}
        </p>
      </div>
      <StatusBadge {status} />
    </header>

    {#if errorMessage}
      <div class="val-error" role="alert">{errorMessage}</div>
    {/if}

    <div class="val-grid">
      <div class="val-map-preview" aria-label={t("export.legend")}>
        {#if staticMapSvg}
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          <div class="val-map-svg">{@html staticMapSvg}</div>
        {:else}
          <div class="val-map-frame">
            <p class="t-small val-meta">{t("app.commune")}</p>
            <p class="t-micro val-meta">{t("map.attribution")}</p>
          </div>
        {/if}
      </div>

      <!-- Plain text summary list — NO stat tiles (design.md §5.4) -->
      <ul class="val-summary">
        <li class="val-summary__item">
          <span class="t-figure">{closuresCount}</span>
          <span>
            {t("step.closures").toLocaleLowerCase("fr-FR")}{#if closedStreets.length > 0}
              — {closedStreets.join(", ")}{/if}
          </span>
        </li>
        <li class="val-summary__item">
          <span class="t-figure">{detoursCount}</span>
          <span>{t("step.detours").toLocaleLowerCase("fr-FR")}, {formatAddedTimeFr(maxDeltaS)}</span
          >
        </li>
        <li
          class="val-summary__item {blockingAlertsCount === 0
            ? 'val-summary__item--ok'
            : 'val-summary__item--blocking'}"
        >
          <span class="t-figure">{blockingAlertsCount}</span>
          <span>{t("alert.blocking").toLocaleLowerCase("fr-FR")}</span>
        </li>
        <li class="val-summary__item">
          <span class="t-figure">{verifiedAlertsCount}</span>
          <span>{t("alert.checked").toLocaleLowerCase("fr-FR")}</span>
        </li>
        <li class="val-summary__item">
          <span class="t-figure">{signsCount}</span>
          <span>{t("step.signs").toLocaleLowerCase("fr-FR")}</span>
        </li>
      </ul>
    </div>

    {#if status === "a_valider" && data.canApprove}
      <div class="val-actions">
        <Button
          variant="primary"
          disabled={submitting || blockingAlertsCount > 0}
          onclick={() => void handleApprove()}
        >
          {t("wf.approve")}
        </Button>
        <Button
          variant="secondary"
          onclick={() => {
            showReturnBox = !showReturnBox;
          }}
        >
          {t("wf.return")}
        </Button>
      </div>
    {:else if status === "a_valider" && !data.canApprove}
      <p class="t-small val-meta">
        {t("status.a_valider")} — {t("wf.sent")}
      </p>
    {:else if status === "valide"}
      <div class="val-actions">
        <a class="val-back t-body" href={resolve("/(staff)/app/evenements/[id]", { id: eventId })}>
          {t("wf.approved")} — {t("wf.publish")} →
        </a>
      </div>
    {/if}

    {#if showReturnBox}
      <form class="val-return-form" onsubmit={handleReturn}>
        <label class="t-small val-label" for="return-comment">{t("wf.return.label")}</label>
        <textarea
          id="return-comment"
          rows="3"
          required
          class="val-textarea"
          bind:value={returnComment}
        ></textarea>
        <div>
          <Button type="submit" variant="secondary" disabled={submitting || !returnComment.trim()}>
            {t("wf.return")}
          </Button>
        </div>
      </form>
    {/if}

    <p class="t-small val-meta">{t("pub.disclaimer")}</p>
  </main>

  <Toast
    message={toastMessage}
    onDismiss={() => {
      toastMessage = null;
    }}
  />
</div>

<style>
  .val-page {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .val-main {
    max-width: 960px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6) var(--s-16);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .val-back {
    color: var(--c-river);
    text-decoration: none;
    align-self: flex-start;
  }

  .val-back:hover {
    text-decoration: underline;
  }

  .val-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-4);
    padding-bottom: var(--s-4);
    border-bottom: 1px solid var(--c-line);
  }

  .val-meta {
    color: var(--c-slate-2);
  }

  .val-error {
    padding: var(--s-3) var(--s-4);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-left: 4px solid var(--c-red);
    color: var(--c-red);
  }

  .val-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(240px, 1fr);
    gap: var(--s-6);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    padding: var(--s-6);
  }

  @media (max-width: 720px) {
    .val-grid {
      grid-template-columns: 1fr;
    }
  }

  .val-map-svg :global(svg) {
    display: block;
    width: 100%;
    height: auto;
    border: 1px solid var(--c-line);
  }

  .val-map-frame {
    min-height: 220px;
    height: 100%;
    padding: var(--s-4);
    background-color: var(--c-stone);
    border: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }

  .val-summary {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }

  .val-summary__item {
    display: flex;
    align-items: baseline;
    gap: var(--s-2);
    padding: var(--s-3) 0;
    border-bottom: 1px solid var(--c-line);
    font: var(--t-body);
  }

  .val-summary__item--ok {
    color: var(--c-green);
    font-weight: 600;
  }

  .val-summary__item--blocking {
    color: var(--c-red);
    font-weight: 600;
  }

  .val-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }

  .val-return-form {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    padding: var(--s-4);
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .val-label {
    color: var(--c-slate);
    font-weight: 500;
  }

  .val-textarea {
    width: 100%;
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }
</style>
