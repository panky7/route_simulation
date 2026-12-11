<script lang="ts">
  import { resolve } from "$app/paths";
  import SignPanel from "../../../lib/components/SignPanel.svelte";
  import { t } from "../../../lib/i18n/index.js";
  import type { PageData } from "./$types.js";

  interface Props {
    data: PageData;
  }

  const { data }: Props = $props();
  const hasAny = $derived(
    data.groups.current.length > 0 ||
      data.groups.upcoming.length > 0 ||
      data.groups.past.length > 0,
  );
</script>

<svelte:head>
  <title>{t("pub.index.title")} — {t("pub.org")}</title>
  <meta name="description" content="{t('pub.index.title')} — {t('pub.org')}" />
</svelte:head>

<div class="pub-page">
  <header class="pub-header">
    <p class="pub-org">{t("pub.org")}</p>
    <h1 class="pub-title">{t("pub.index.title")}</h1>
  </header>

  <main class="pub-main">
    {#if !hasAny}
      <p class="pub-empty">{t("pub.index.empty")}</p>
    {:else}
      {#if data.groups.current.length > 0}
        <section class="pub-group" aria-labelledby="group-current">
          <h2 id="group-current" class="pub-group__title">
            <span class="live-dot" aria-hidden="true"></span>
            {t("pub.index.current")}
          </h2>
          <ul class="event-list">
            {#each data.groups.current as item (item.slug)}
              <li class="event-row">
                <a
                  href={resolve("/(public)/evenements/[slug]", { slug: item.slug })}
                  class="event-row__link"
                >
                  <SignPanel variant="date-chip">{item.shortDate}</SignPanel>
                  <span class="event-row__body">
                    <span class="event-row__name">{item.name}</span>
                    {#if item.closedStreetsSummary}
                      <span class="event-row__streets">{item.closedStreetsSummary}</span>
                    {/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if data.groups.upcoming.length > 0}
        <section class="pub-group" aria-labelledby="group-upcoming">
          <h2 id="group-upcoming" class="pub-group__title">{t("pub.index.upcoming")}</h2>
          <ul class="event-list">
            {#each data.groups.upcoming as item (item.slug)}
              <li class="event-row">
                <a
                  href={resolve("/(public)/evenements/[slug]", { slug: item.slug })}
                  class="event-row__link"
                >
                  <SignPanel variant="date-chip">{item.shortDate}</SignPanel>
                  <span class="event-row__body">
                    <span class="event-row__name">
                      {item.name}
                      {#if item.status === "annule"}
                        <span class="cancelled-tag">({t("status.annule")})</span>
                      {/if}
                    </span>
                    {#if item.closedStreetsSummary}
                      <span class="event-row__streets">{item.closedStreetsSummary}</span>
                    {/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if data.groups.past.length > 0}
        <section class="pub-group" aria-labelledby="group-past">
          <h2 id="group-past" class="pub-group__title">{t("pub.index.past")}</h2>
          <ul class="event-list">
            {#each data.groups.past as item (item.slug)}
              <li class="event-row event-row--past">
                <a
                  href={resolve("/(public)/evenements/[slug]", { slug: item.slug })}
                  class="event-row__link"
                >
                  <SignPanel variant="date-chip">{item.shortDate}</SignPanel>
                  <span class="event-row__body">
                    <span class="event-row__name">{item.name}</span>
                    {#if item.closedStreetsSummary}
                      <span class="event-row__streets">{item.closedStreetsSummary}</span>
                    {/if}
                  </span>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}
  </main>

  <footer class="pub-footer">
    <p class="pub-disclaimer">{t("pub.disclaimer")}</p>
    <p class="pub-footer-links">
      <span>{t("map.attribution")}</span>
      <span aria-hidden="true">·</span>
      <a href={resolve("/(public)/accessibilite")}>Déclaration d'accessibilité</a>
    </p>
  </footer>
</div>

<style>
  .pub-page {
    min-height: 100vh;
    background-color: var(--c-paper);
    color: var(--c-slate);
    max-width: 720px;
    margin: 0 auto;
    padding: var(--s-6) var(--s-4) var(--s-8);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .pub-header {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    border-bottom: 1px solid var(--c-rule);
    padding-bottom: var(--s-4);
  }

  .pub-org {
    margin: 0;
    font: var(--t-small);
    color: var(--c-slate-2);
    font-weight: 600;
  }

  .pub-title {
    margin: 0;
    font: var(--t-h1);
    color: var(--c-slate);
  }

  .pub-main {
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
    flex: 1;
  }

  .pub-empty {
    margin: 0;
    font: var(--t-body);
    color: var(--c-slate-2);
  }

  .pub-group {
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .pub-group__title {
    margin: 0;
    font: var(--t-h2);
    color: var(--c-slate);
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
  }

  .live-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background-color: var(--c-red);
    display: inline-block;
  }

  .event-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--c-rule);
  }

  .event-row {
    border-bottom: 1px solid var(--c-rule);
  }

  .event-row__link {
    display: flex;
    align-items: center;
    gap: var(--s-4);
    padding: var(--s-4) 0;
    min-height: 44px;
    text-decoration: none;
    color: inherit;
  }

  .event-row__link:hover .event-row__name {
    text-decoration: underline;
  }

  .event-row__body {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
    min-width: 0;
  }

  .event-row__name {
    font: var(--t-h3);
    color: var(--c-slate);
  }

  .event-row__streets {
    font: var(--t-street);
    color: var(--c-slate-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .event-row--past .event-row__name {
    color: var(--c-slate-2);
  }

  .cancelled-tag {
    color: var(--c-red);
    font-weight: 600;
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

  .pub-disclaimer,
  .pub-footer-links {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-2);
  }

  .pub-footer-links a {
    color: var(--c-river);
  }
</style>
