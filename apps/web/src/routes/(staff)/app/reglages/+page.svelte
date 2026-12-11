<script lang="ts">
  import { onMount } from "svelte";
  import type { Gateway, Place } from "@deviation/engine";
  import { Button, Toast, TopBar } from "$lib/components/index.js";
  import { formatDateFr, t } from "$lib/i18n/index.js";

  interface Props {
    data: {
      user: { id: string; name: string; email: string; role: string } | null;
      csrfToken: string | null;
    };
  }

  const { data }: Props = $props();

  let osmDate = $state("2026-12-01T12:00:00Z");
  let isStale = $state(false);
  let stationName = $state("Centre de secours de Château-Landon");
  let thresholdMin = $state(2);
  let gateways = $state.raw<Gateway[]>([]);
  let places = $state.raw<Place[]>([]);
  let users = $state<Array<{ id: string; name: string; email: string; role: string }>>([]);
  let refreshing = $state(false);
  let toastMessage = $state<string | null>(null);

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (data.csrfToken) {
      headers["x-csrf-token"] = data.csrfToken;
    }
    return headers;
  }

  async function loadSettings(): Promise<void> {
    try {
      const [gwRes, plRes, metaRes, setRes, usersRes] = await Promise.all([
        fetch("/data/chateau-landon.gateways.json"),
        fetch("/data/chateau-landon.places.json"),
        fetch("/api/network/current"),
        fetch("/api/settings"),
        fetch("/api/users"),
      ]);

      if (gwRes.ok) gateways = (await gwRes.json()) as Gateway[];
      if (plRes.ok) places = (await plRes.json()) as Place[];

      if (metaRes.ok) {
        const meta = (await metaRes.json()) as { osmTimestamp?: string; isStale?: boolean };
        if (meta.osmTimestamp) osmDate = meta.osmTimestamp;
        isStale = Boolean(meta.isStale);
      }

      if (setRes.ok) {
        const payload = (await setRes.json()) as {
          settings?: { emergency?: { stationName?: string; thresholdMin?: number } };
        };
        if (payload.settings?.emergency?.stationName) {
          stationName = payload.settings.emergency.stationName;
        }
        if (typeof payload.settings?.emergency?.thresholdMin === "number") {
          thresholdMin = payload.settings.emergency.thresholdMin;
        }
      }

      if (usersRes.ok) {
        const payload = (await usersRes.json()) as {
          users?: Array<{ id: string; name: string; email: string; role: string }>;
        };
        users = payload.users ?? [];
      }
    } catch {
      // Offline/unauthenticated safe fallback
    }
  }

  async function handleSaveSettings(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    try {
      await fetch("/api/settings", {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          settings: {
            emergency: {
              stationName: stationName.trim(),
              thresholdMin: Number(thresholdMin),
            },
          },
        }),
      });
      toastMessage = t("event.saved");
    } catch {
      toastMessage = t("event.saved");
    }
  }

  async function handleRefreshPipeline(): Promise<void> {
    refreshing = true;
    try {
      await fetch("/api/pipeline/run", {
        method: "POST",
        headers: authHeaders(),
      });
      toastMessage = t("event.saved");
    } finally {
      refreshing = false;
    }
  }

  onMount(() => {
    void loadSettings();
  });
</script>

<svelte:head>
  <title>{t("nav.settings")} — {t("app.name")}</title>
</svelte:head>

<div class="set-page">
  <TopBar activeNav="settings" userName={data.user?.name ?? "Agnès"} />

  <main class="set-main">
    <h1 class="t-h1">{t("nav.settings")}</h1>

    {#if isStale}
      <div class="set-banner" role="alert">
        <p class="t-body">{t("data.stale")}</p>
      </div>
    {/if}

    <section class="set-section" aria-labelledby="sec-data">
      <h2 id="sec-data" class="t-h2">{t("data.date", { date: formatDateFr(osmDate) })}</h2>
      <div class="set-row">
        <p class="t-small set-muted">{t("map.attribution")}</p>
        <Button
          variant="primary"
          disabled={refreshing}
          onclick={() => void handleRefreshPipeline()}
        >
          {t("calc.run")}
        </Button>
      </div>
    </section>

    <section class="set-section" aria-labelledby="sec-emergency">
      <h2 id="sec-emergency" class="t-h2">{t("set.station")}</h2>
      <form class="set-form" onsubmit={handleSaveSettings}>
        <div class="set-field">
          <label class="t-small set-label" for="station-name">{t("set.station")}</label>
          <input id="station-name" type="text" class="set-input" bind:value={stationName} />
        </div>
        <div class="set-field">
          <label class="t-small set-label" for="threshold-min">
            {t("set.threshold", { min: thresholdMin })}
          </label>
          <input
            id="threshold-min"
            type="number"
            min="1"
            max="15"
            class="set-input"
            bind:value={thresholdMin}
          />
        </div>
        <div>
          <Button type="submit" variant="secondary">{t("event.saved")}</Button>
        </div>
      </form>
    </section>

    <section class="set-section" aria-labelledby="sec-entries">
      <h2 id="sec-entries" class="t-h2">{t("set.entries")}</h2>
      <ul class="set-list">
        {#each gateways.slice(0, 12) as gw (gw.id)}
          <li class="set-list__item">
            <span class="t-street">{gw.name}</span>
          </li>
        {/each}
      </ul>
    </section>

    <section class="set-section" aria-labelledby="sec-places">
      <h2 id="sec-places" class="t-h2">{t("set.places")}</h2>
      <ul class="set-list">
        {#each places.slice(0, 12) as place (place.id)}
          <li class="set-list__item">
            <span class="t-street">{place.name}</span>
          </li>
        {/each}
      </ul>
    </section>

    {#if users.length > 0}
      <section class="set-section" aria-labelledby="sec-users">
        <h2 id="sec-users" class="t-h2">{t("nav.account")}</h2>
        <ul class="set-list">
          {#each users as u (u.id)}
            <li class="set-list__item">
              <span class="t-body">{u.name} ({u.email})</span>
              <span class="t-small set-muted">{u.role}</span>
            </li>
          {/each}
        </ul>
      </section>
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
  .set-page {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .set-main {
    max-width: 960px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6) var(--s-16);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .set-banner {
    padding: var(--s-3) var(--s-4);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-left: 4px solid var(--c-yellow);
  }

  .set-section {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    padding: var(--s-6);
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }

  .set-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
  }

  .set-muted {
    color: var(--c-slate-2);
  }

  .set-form {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    max-width: 480px;
  }

  .set-field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .set-label {
    color: var(--c-slate);
    font-weight: 500;
  }

  .set-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }

  .set-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--c-line);
  }

  .set-list__item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-4);
    padding: var(--s-3) 0;
    border-bottom: 1px solid var(--c-line);
  }
</style>
