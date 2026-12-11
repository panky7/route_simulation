<script lang="ts">
  import { resolve } from "$app/paths";
  import SignPanel from "../../../../lib/components/SignPanel.svelte";
  import { formatTimeFr, t } from "../../../../lib/i18n/index.js";
  import type { PublicAddressCheckResult } from "../../../../lib/server/network-data.js";
  import type { PageData } from "./$types.js";

  interface Props {
    data: PageData;
  }

  const { data }: Props = $props();

  let addressQuery = $state("");
  let addressResult = $state<PublicAddressCheckResult | null>(null);
  let searching = $state(false);
  let searchError = $state<string | null>(null);
  let interactiveMapActive = $state(false);
  let mapContainerMobile = $state<HTMLDivElement | null>(null);
  let mapContainerDesktop = $state<HTMLDivElement | null>(null);

  $effect(() => {
    addressQuery = data.initialQuery;
    addressResult = data.initialAddressCheck;
  });

  async function activateInteractiveMap(): Promise<void> {
    if (interactiveMapActive) return;
    interactiveMapActive = true;
    await Promise.resolve();
    const container = window.innerWidth >= 960 ? mapContainerDesktop : mapContainerMobile;
    if (!container) return;

    try {
      const [{ initMapLibre }, mapMod] = await Promise.all([
        import("../../../../lib/map/browser.js"),
        import("../../../../lib/map/index.js"),
      ]);
      const maplibregl = initMapLibre();
      const style = mapMod.createBasemapStyle(window.location.origin);

      const firstCoord = data.event.closures[0]?.geometry.coordinates[0] ?? [2.702, 48.1495];
      const map = new maplibregl.Map({
        container,
        style,
        center: firstCoord,
        zoom: 14.5,
        attributionControl: false,
      });

      map.on("load", () => {
        mapMod.registerMapPatterns(map);
        mapMod.ensureOverlayLayers(map);
        mapMod.updateOverlayData(map, {
          closures: {
            type: "FeatureCollection",
            features: data.event.closures.map((c, idx) => ({
              type: "Feature",
              id: idx,
              geometry: c.geometry,
              properties: { label: c.label, selected: false },
            })),
          },
        });
      });
    } catch {
      interactiveMapActive = false;
    }
  }

  const statusText = $derived.by(() => {
    switch (data.event.status) {
      case "en_cours":
        return t("pub.status.current");
      case "termine":
        return t("pub.status.finished");
      case "annule":
        return t("pub.status.cancelled");
      default:
        return t("pub.status.upcoming");
    }
  });

  const ogDescription = $derived.by(() => {
    const streets = data.event.closures
      .map((c) => c.label)
      .slice(0, 3)
      .join(", ");
    return streets
      ? `${data.event.dateRange} — ${t("pub.closed.title")} : ${streets}.`
      : `${data.event.dateRange} — ${t("pub.org")}`;
  });

  const addressMessage = $derived.by(() => {
    if (!addressResult) return null;
    if (addressResult.status === "notFound") {
      return t("pub.address.notFound");
    }
    if (addressResult.status === "ok") {
      return t("pub.address.ok");
    }
    if (addressResult.status === "near") {
      return t("pub.address.near");
    }
    const start = addressResult.closure?.startsAt ?? data.event.startsAt;
    const end = addressResult.closure?.endsAt ?? data.event.endsAt;
    const windowStr = `de ${formatTimeFr(start)} à ${formatTimeFr(end)}`;
    if (addressResult.status === "closed") {
      return t("pub.address.closed", { window: windowStr });
    }
    return t("pub.address.closedNoException", {
      window: windowStr,
      start: formatTimeFr(start),
    });
  });

  async function handleAddressSubmit(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    const trimmed = addressQuery.trim();
    if (trimmed.length < 2) {
      addressResult = { status: "notFound", address: null, closure: null, suggestions: [] };
      return;
    }
    searching = true;
    searchError = null;
    try {
      const resp = await fetch(
        `/api/public/address?q=${encodeURIComponent(trimmed)}&slug=${encodeURIComponent(data.event.slug)}`,
      );
      if (resp.status === 429) {
        searchError = t("auth.ratelimit");
        return;
      }
      if (!resp.ok) {
        searchError = t("pub.address.notFound");
        return;
      }
      addressResult = (await resp.json()) as PublicAddressCheckResult;
    } catch {
      searchError = t("pub.address.notFound");
    } finally {
      searching = false;
    }
  }
</script>

<svelte:head>
  <title>{data.event.name} — {t("pub.org")}</title>
  <meta name="description" content={ogDescription} />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="fr_FR" />
  <meta property="og:title" content="{data.event.name} — {t('pub.org')}" />
  <meta property="og:description" content={ogDescription} />
  <meta property="og:url" content={data.canonicalUrl} />
  <meta property="og:image" content={data.ogImageUrl} />
</svelte:head>

<div class="pub-event">
  <div class="pub-event__content">
    <header class="pub-event__header">
      <nav aria-label="Fil d'Ariane" class="pub-breadcrumb">
        <a href={resolve("/(public)/evenements")}>{t("pub.org")}</a>
      </nav>

      <SignPanel variant="public-title">
        <h1 class="pub-sign-title">{data.event.name}</h1>
        <p class="pub-sign-dates">{data.event.dateRange}</p>
      </SignPanel>

      <p class="pub-status pub-status--{data.event.status}">
        <span class="pub-status__dot" aria-hidden="true"></span>
        <span>{statusText}</span>
      </p>

      {#if data.event.description}
        <p class="pub-description">{data.event.description}</p>
      {/if}
    </header>

    <section class="pub-map-mobile" aria-label={t("export.legend")}>
      {#if interactiveMapActive}
        <div class="pub-map-canvas" bind:this={mapContainerMobile}></div>
      {:else}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html data.staticMapSvg}
        <button type="button" class="map-activate-btn" onclick={activateInteractiveMap}>
          Activer la carte interactive
        </button>
      {/if}
    </section>

    <section class="pub-section" aria-labelledby="address-heading">
      <h2 id="address-heading" class="pub-section__title">{t("pub.address.title")}</h2>
      <form class="address-form" method="GET" onsubmit={handleAddressSubmit}>
        <label class="sr-only" for="address-input">{t("pub.address.placeholder")}</label>
        <input
          id="address-input"
          name="adresse"
          type="search"
          class="address-input"
          placeholder={t("pub.address.placeholder")}
          bind:value={addressQuery}
          autocomplete="street-address"
        />
        <button type="submit" class="address-submit" disabled={searching}>
          {searching ? "…" : "Vérifier"}
        </button>
      </form>

      <div class="address-live" role="status" aria-live="polite">
        {#if searchError}
          <p class="address-result address-result--warn">{searchError}</p>
        {:else if addressMessage}
          <p
            class="address-result address-result--{addressResult?.status === 'ok'
              ? 'ok'
              : addressResult?.status === 'notFound'
                ? 'neutral'
                : 'warn'}"
          >
            {#if addressResult?.address}
              <strong>{addressResult.address.label} :</strong>
            {/if}
            {addressMessage}
          </p>
        {/if}
      </div>
    </section>

    {#if data.event.status !== "annule"}
      <section class="pub-section" aria-labelledby="closed-heading">
        <h2 id="closed-heading" class="pub-section__title">{t("pub.closed.title")}</h2>
        {#if data.event.closures.length === 0}
          <p class="pub-muted">{t("pub.index.empty")}</p>
        {:else}
          <ul class="pub-list">
            {#each data.event.closures as closure (closure.label + closure.window)}
              <li class="pub-list__item">
                <span class="street-name">{closure.label}</span>
                <span class="street-meta">
                  {closure.window}{#if closure.exceptions.length > 0}{t("pub.closed.except", {
                      list: closure.exceptions.join(", "),
                    })}{/if}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      {#if data.event.howto.length > 0}
        <section class="pub-section" aria-labelledby="howto-heading">
          <h2 id="howto-heading" class="pub-section__title">{t("pub.howto.title")}</h2>
          <ul class="pub-list">
            {#each data.event.howto as row (`${row.from}-${row.to}`)}
              <li class="pub-list__item">
                {t("pub.howto.row", {
                  from: row.from,
                  to: row.to,
                  streets: row.via.join(", "),
                })}
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}

    <section class="pub-actions" aria-label="Téléchargements">
      <a
        class="action-link action-link--primary"
        href={resolve("/(public)/evenements/[slug]/plan.pdf", { slug: data.event.slug })}
        >{t("pub.pdf")}</a
      >
      <a
        class="action-link"
        href={resolve("/(public)/evenements/[slug]/agenda.ics", { slug: data.event.slug })}
        >{t("pub.ics")}</a
      >
    </section>

    <footer class="pub-footer">
      {#if data.event.arrete}
        <p class="pub-meta">
          {t("pub.arrete", { number: data.event.arrete.number, date: data.event.arrete.date })}
        </p>
      {/if}
      {#if data.publicPhone}
        <p class="pub-meta">{t("pub.contact", { phone: data.publicPhone })}</p>
      {/if}
      <p class="pub-meta">{t("data.date", { date: data.event.dataDate })}</p>
      <p class="pub-disclaimer">{t("pub.disclaimer")}</p>
      <p class="pub-meta">
        <span>{t("map.attribution")}</span>
        <span aria-hidden="true"> · </span>
        <a href={resolve("/(public)/accessibilite")}>Déclaration d'accessibilité</a>
      </p>
    </footer>
  </div>

  <aside class="pub-map-desktop" aria-label={t("export.legend")}>
    <div class="pub-map-desktop__sticky">
      {#if interactiveMapActive}
        <div class="pub-map-canvas pub-map-canvas--desktop" bind:this={mapContainerDesktop}></div>
      {:else}
        <div class="pub-map-static-wrap">
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html data.staticMapSvg}
          <button type="button" class="map-activate-btn" onclick={activateInteractiveMap}>
            Activer la carte interactive
          </button>
        </div>
      {/if}
    </div>
  </aside>
</div>

<style>
  .pub-event {
    min-height: 100vh;
    background-color: var(--c-paper);
    color: var(--c-slate);
    display: grid;
    grid-template-columns: 1fr;
  }

  .pub-event__content {
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: var(--s-5) var(--s-4) var(--s-8);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .pub-event__header {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .pub-breadcrumb a {
    font: var(--t-small);
    font-weight: 600;
    color: var(--c-slate-2);
    text-decoration: none;
  }

  .pub-breadcrumb a:hover {
    text-decoration: underline;
  }

  .pub-sign-title {
    margin: 0;
    font: var(--t-public);
    color: var(--c-slate);
  }

  .pub-sign-dates {
    margin: 0;
    font: var(--t-h3);
    color: var(--c-slate);
  }

  .pub-status {
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
    font: var(--t-small);
    font-weight: 600;
  }

  .pub-status__dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background-color: var(--c-slate-3);
    display: inline-block;
  }

  .pub-status--a_venir .pub-status__dot {
    background-color: var(--c-red);
  }

  .pub-status--en_cours .pub-status__dot {
    background-color: var(--c-red);
  }

  .pub-status--annule {
    color: var(--c-red);
  }

  .pub-status--annule .pub-status__dot {
    background-color: var(--c-red);
  }

  .pub-description {
    margin: 0;
    font: var(--t-body);
    color: var(--c-slate-2);
  }

  .pub-map-mobile {
    position: relative;
    border: 1px solid var(--c-rule);
    border-radius: var(--r-btn);
    overflow: hidden;
    line-height: 0;
  }

  .pub-map-static-wrap {
    position: relative;
    width: 100%;
  }

  .pub-map-canvas {
    width: 100%;
    height: 55vh;
    min-height: 300px;
  }

  .pub-map-canvas--desktop {
    height: calc(100vh - 32px);
  }

  .map-activate-btn {
    position: absolute;
    left: var(--s-3);
    top: var(--s-3);
    min-height: 44px;
    padding: 0 var(--s-3);
    border: 1.5px solid var(--c-slate);
    border-radius: var(--r-btn);
    background-color: var(--c-paper);
    color: var(--c-slate);
    font: var(--t-small);
    font-weight: 600;
    cursor: pointer;
  }

  .pub-map-mobile :global(svg),
  .pub-map-desktop :global(svg) {
    width: 100%;
    height: auto;
    display: block;
  }

  .pub-map-desktop {
    display: none;
  }

  .pub-section {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
    border-top: 1px solid var(--c-rule);
    padding-top: var(--s-5);
  }

  .pub-section__title {
    margin: 0;
    font: var(--t-h2);
    color: var(--c-slate);
  }

  .address-form {
    display: flex;
    gap: var(--s-2);
    flex-wrap: wrap;
  }

  .address-input {
    flex: 1 1 200px;
    min-height: 44px;
    padding: 0 var(--s-3);
    border: 1.5px solid var(--c-slate);
    border-radius: var(--r-btn);
    background-color: var(--c-paper);
    color: var(--c-slate);
    font: var(--t-body);
  }

  .address-submit {
    min-height: 44px;
    min-width: 96px;
    padding: 0 var(--s-4);
    border: 1.5px solid var(--c-slate);
    border-radius: var(--r-btn);
    background-color: var(--c-yellow);
    color: var(--c-slate);
    font-family: var(--font-display);
    font-size: 16px;
    font-weight: 650;
    cursor: pointer;
  }

  .address-live {
    min-height: 24px;
  }

  .address-result {
    margin: 0;
    padding: var(--s-3);
    border-left: 4px solid var(--c-slate-3);
    background-color: var(--c-stone);
    font: var(--t-body);
  }

  .address-result--ok {
    border-left-color: var(--c-green);
  }

  .address-result--warn {
    border-left-color: var(--c-red);
  }

  .pub-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .pub-list__item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: var(--s-3);
    border-bottom: 1px solid var(--c-rule);
  }

  .street-name {
    font: var(--t-street);
    color: var(--c-slate);
  }

  .street-meta,
  .pub-muted {
    font: var(--t-small);
    color: var(--c-slate-2);
    margin: 0;
  }

  .pub-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    border-top: 1px solid var(--c-rule);
    padding-top: var(--s-5);
  }

  .action-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0 var(--s-4);
    border-radius: var(--r-btn);
    border: 1.5px solid var(--c-slate);
    background-color: var(--c-paper);
    color: var(--c-slate);
    text-decoration: none;
    font-family: var(--font-display);
    font-size: 15px;
    font-weight: 600;
  }

  .action-link:hover {
    text-decoration: underline;
  }

  .pub-footer {
    border-top: 1px solid var(--c-rule);
    padding-top: var(--s-4);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    font: var(--t-small);
    color: var(--c-slate-2);
  }

  .pub-meta,
  .pub-disclaimer {
    margin: 0;
  }

  .pub-footer a {
    color: var(--c-river);
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  @media (min-width: 960px) {
    .pub-event {
      grid-template-columns: minmax(420px, 640px) 1fr;
    }

    .pub-event__content {
      margin: 0;
      padding: var(--s-6) var(--s-6) var(--s-8);
    }

    .pub-map-mobile {
      display: none;
    }

    .pub-map-desktop {
      display: block;
      border-left: 1px solid var(--c-rule);
      background-color: var(--c-stone);
    }

    .pub-map-desktop__sticky {
      position: sticky;
      top: 0;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: var(--s-4);
    }
  }
</style>
