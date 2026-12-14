<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { onMount } from "svelte";
  import {
    Button,
    EmptyState,
    SignPanel,
    StatusBadge,
    Toast,
    TopBar,
  } from "$lib/components/index.js";
  import {
    EVENT_TYPES,
    formatShortDateFr,
    t,
    type EventStatus,
    type EventType,
  } from "$lib/i18n/index.js";

  interface StaffEventSummary {
    id: string;
    slug: string;
    name: string;
    type: EventType;
    organiser: string | null;
    startsAt: string;
    endsAt: string;
    status: EventStatus;
    isTemplate: number;
    closedStreets?: string[];
  }

  interface Props {
    data: {
      user: { id: string; name: string; email: string; role: string } | null;
      csrfToken: string | null;
      canCreate: boolean;
      canApprove: boolean;
      initialEvents: StaffEventSummary[];
    };
  }

  const { data }: Props = $props();

  // eslint-disable-next-line svelte/prefer-writable-derived
  let events = $state<StaffEventSummary[]>([]);
  $effect(() => {
    events = data.initialEvents ?? [];
  });
  let activeFilter = $state<"all" | "templates">("all");
  let showCreateForm = $state(false);
  let creating = $state(false);
  let errorMessage = $state<string | null>(null);
  let toastMessage = $state<string | null>(null);

  let formName = $state("");
  let formType = $state<EventType>("brocante");
  let formOrganiser = $state("");
  let formStart = $state("2027-06-12T06:00");
  let formEnd = $state("2027-06-12T19:00");
  let formDescription = $state("");

  const nowMs = $derived(Date.now());
  const visibleEvents = $derived(
    activeFilter === "templates" ? events.filter((ev) => ev.isTemplate === 1) : events,
  );
  const upcomingEvents = $derived(
    visibleEvents.filter(
      (ev) =>
        ev.status !== "termine" &&
        ev.status !== "annule" &&
        new Date(ev.endsAt).getTime() >= nowMs - 86_400_000,
    ),
  );
  const pastEvents = $derived(
    visibleEvents.filter(
      (ev) =>
        ev.status === "termine" ||
        ev.status === "annule" ||
        new Date(ev.endsAt).getTime() < nowMs - 86_400_000,
    ),
  );

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (data.csrfToken) {
      headers["x-csrf-token"] = data.csrfToken;
    }
    return headers;
  }

  async function refreshEvents(): Promise<void> {
    if (!data.user) return;
    try {
      const response = await fetch("/api/events");
      if (!response.ok) return;
      const payload = (await response.json()) as { events?: StaffEventSummary[] };
      if (Array.isArray(payload.events)) {
        events = payload.events;
      }
    } catch {
      // Keep SSR-loaded events on transient network error
    }
  }

  async function handleCreateSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!formName.trim() || creating || !data.canCreate) return;
    creating = true;
    errorMessage = null;

    try {
      const response = await fetch("/api/events", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          name: formName.trim(),
          type: formType,
          organiser: formOrganiser.trim() || null,
          startsAt: new Date(formStart).toISOString(),
          endsAt: new Date(formEnd).toISOString(),
          description: formDescription.trim() || null,
        }),
      });

      if (response.ok) {
        const created = (await response.json()) as { event?: StaffEventSummary };
        if (created.event) {
          events = [created.event, ...events];
          showCreateForm = false;
          formName = "";
          await goto(resolve("/(staff)/app/evenements/[id]", { id: created.event.id }));
          return;
        }
      } else {
        const payload = (await response.json().catch(() => ({}))) as { message?: string };
        errorMessage = payload.message ?? t("calc.failed");
      }
    } catch {
      errorMessage = t("calc.failed");
    } finally {
      creating = false;
    }
  }

  async function handleDuplicate(ev: StaffEventSummary): Promise<void> {
    if (!data.canCreate) return;
    errorMessage = null;
    try {
      const response = await fetch("/api/events", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          fromEventId: ev.id,
          name: ev.name,
          startsAt: ev.startsAt,
          endsAt: ev.endsAt,
        }),
      });
      if (response.ok) {
        const dup = (await response.json()) as { event?: StaffEventSummary };
        if (dup.event) {
          await goto(resolve("/(staff)/app/evenements/[id]", { id: dup.event.id }));
          return;
        }
      } else {
        const payload = (await response.json().catch(() => ({}))) as { message?: string };
        errorMessage = payload.message ?? t("calc.failed");
      }
    } catch {
      errorMessage = t("calc.failed");
    }
  }

  onMount(() => {
    void refreshEvents();
  });
</script>

<svelte:head>
  <title>{t("events.title")} — {t("app.name")}</title>
</svelte:head>

<div class="events-page">
  <TopBar activeNav="events" userName={data.user?.name} />

  <main class="events-main">
    <div class="events-header">
      <div class="events-header__left">
        <h1 class="t-h1">{t("events.title")}</h1>
        <div class="events-filters">
          <Button
            variant="quiet"
            ariaPressed={activeFilter === "all"}
            onclick={() => {
              activeFilter = "all";
            }}
          >
            {t("events.filter.upcoming")}
          </Button>
          <Button
            variant="quiet"
            ariaPressed={activeFilter === "templates"}
            onclick={() => {
              activeFilter = activeFilter === "templates" ? "all" : "templates";
            }}
          >
            {t("events.templates")}
          </Button>
        </div>
      </div>

      {#if data.canCreate}
        <Button
          variant="primary"
          onclick={() => {
            showCreateForm = !showCreateForm;
            errorMessage = null;
          }}
        >
          {t("events.new")}
        </Button>
      {/if}
    </div>

    {#if errorMessage}
      <div class="events-error" role="alert">{errorMessage}</div>
    {/if}

    {#if showCreateForm && data.canCreate}
      <form class="create-panel" onsubmit={handleCreateSubmit}>
        <div class="form-grid">
          <div class="form-field form-field--wide">
            <label class="t-small form-label" for="ev-name">{t("event.name.label")}</label>
            <input
              id="ev-name"
              type="text"
              required
              class="form-input"
              placeholder={t("event.name.hint")}
              bind:value={formName}
            />
          </div>

          <div class="form-field">
            <label class="t-small form-label" for="ev-type">{t("event.type.label")}</label>
            <select id="ev-type" class="form-input" bind:value={formType}>
              {#each EVENT_TYPES as evType (evType)}
                <option value={evType}>{t(`event.type.${evType}`)}</option>
              {/each}
            </select>
          </div>

          <div class="form-field">
            <label class="t-small form-label" for="ev-org">{t("event.organiser.label")}</label>
            <input id="ev-org" type="text" class="form-input" bind:value={formOrganiser} />
          </div>

          <div class="form-field">
            <label class="t-small form-label" for="ev-start">{t("event.start.label")}</label>
            <input
              id="ev-start"
              type="datetime-local"
              required
              class="form-input"
              bind:value={formStart}
            />
          </div>

          <div class="form-field">
            <label class="t-small form-label" for="ev-end">{t("event.end.label")}</label>
            <input
              id="ev-end"
              type="datetime-local"
              required
              class="form-input"
              bind:value={formEnd}
            />
          </div>

          <div class="form-field form-field--wide">
            <label class="t-small form-label" for="ev-desc">{t("event.description.label")}</label>
            <textarea id="ev-desc" rows="2" class="form-input" bind:value={formDescription}
            ></textarea>
          </div>
        </div>

        <div class="create-actions">
          <Button type="submit" variant="secondary" disabled={creating || !formName.trim()}>
            {t("events.new")}
          </Button>
          <Button
            variant="quiet"
            onclick={() => {
              showCreateForm = false;
            }}
          >
            {t("closure.undo")}
          </Button>
        </div>
      </form>
    {/if}

    {#if visibleEvents.length === 0}
      <div class="events-surface">
        <EmptyState message={t("events.empty")} />
      </div>
    {:else}
      {#if upcomingEvents.length > 0}
        <section class="events-group" aria-labelledby="group-upcoming">
          <h2 id="group-upcoming" class="t-h3 events-group__title">
            {t("events.filter.upcoming")}
          </h2>
          <div class="events-list">
            {#each upcomingEvents as ev (ev.id)}
              <div class="event-row">
                <a
                  class="event-row__main"
                  href={resolve("/(staff)/app/evenements/[id]", { id: ev.id })}
                >
                  <SignPanel variant="date-chip">
                    {formatShortDateFr(ev.startsAt)}
                  </SignPanel>
                  <div class="event-row__info">
                    <span class="t-h3 event-row__name">{ev.name}</span>
                    <span class="t-small event-row__meta">
                      {t(
                        `event.type.${ev.type}`,
                      )}{#if ev.closedStreets && ev.closedStreets.length > 0}
                        · {ev.closedStreets.join(", ")}{/if}
                    </span>
                  </div>
                </a>
                <div class="event-row__side">
                  <StatusBadge status={ev.status} />
                  {#if ev.status === "a_valider"}
                    <a
                      class="event-row__action t-small"
                      href={resolve("/(staff)/app/evenements/[id]/validation", { id: ev.id })}
                    >
                      {t("wf.approve")} →
                    </a>
                  {/if}
                  {#if data.canCreate}
                    <Button variant="quiet" onclick={() => void handleDuplicate(ev)}>
                      {t("events.duplicate")}
                    </Button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </section>
      {/if}

      {#if pastEvents.length > 0}
        <section class="events-group" aria-labelledby="group-past">
          <h2 id="group-past" class="t-h3 events-group__title">{t("events.filter.past")}</h2>
          <div class="events-list">
            {#each pastEvents as ev (ev.id)}
              <div class="event-row">
                <a
                  class="event-row__main"
                  href={resolve("/(staff)/app/evenements/[id]", { id: ev.id })}
                >
                  <SignPanel variant="date-chip">
                    {formatShortDateFr(ev.startsAt)}
                  </SignPanel>
                  <div class="event-row__info">
                    <span class="t-h3 event-row__name">{ev.name}</span>
                    <span class="t-small event-row__meta">{t(`event.type.${ev.type}`)}</span>
                  </div>
                </a>
                <div class="event-row__side">
                  <StatusBadge status={ev.status} />
                  {#if ev.status === "a_valider"}
                    <a
                      class="event-row__action t-small"
                      href={resolve("/(staff)/app/evenements/[id]/validation", { id: ev.id })}
                    >
                      {t("wf.approve")} →
                    </a>
                  {/if}
                  {#if data.canCreate}
                    <Button variant="quiet" onclick={() => void handleDuplicate(ev)}>
                      {t("events.duplicate")}
                    </Button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        </section>
      {/if}
    {/if}
  </main>

  <Toast
    message={toastMessage}
    onDismiss={() => {
      toastMessage = null;
    }}
  />
</div>

<style>
  .events-page {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .events-main {
    max-width: 960px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6) var(--s-16);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .events-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
  }

  .events-header__left {
    display: flex;
    align-items: baseline;
    gap: var(--s-4);
  }

  .events-filters {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }

  .create-panel {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    padding: var(--s-6);
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }

  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--s-4);
  }

  .form-field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .form-field--wide {
    grid-column: 1 / -1;
  }

  .form-label {
    color: var(--c-slate);
    font-weight: 500;
  }

  .form-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }

  .create-actions {
    display: flex;
    align-items: center;
    gap: var(--s-3);
  }

  .events-surface {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
  }

  .events-group {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .events-group__title {
    color: var(--c-slate-2);
  }

  .events-list {
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-left: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
  }

  .event-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
    padding: var(--s-3) var(--s-4);
    border-bottom: 1px solid var(--c-line);
  }

  .event-row__main {
    display: flex;
    align-items: center;
    gap: var(--s-4);
    flex: 1 1 320px;
    min-width: 0;
    color: var(--c-slate);
    text-decoration: none;
  }

  .event-row__info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .event-row__name {
    color: var(--c-slate);
  }

  .event-row__meta {
    color: var(--c-slate-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .event-row__side {
    display: flex;
    align-items: center;
    gap: var(--s-4);
  }

  .event-row__action {
    color: var(--c-river);
    font-weight: 600;
    text-decoration: none;
  }

  .event-row__action:hover {
    text-decoration: underline;
  }

  .events-error {
    padding: var(--s-3) var(--s-4);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-left: 4px solid var(--c-red);
    color: var(--c-red);
  }
</style>
