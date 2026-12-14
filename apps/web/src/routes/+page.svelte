<script lang="ts">
  import { resolve } from "$app/paths";
  import { SignPanel, TopBar } from "$lib/components/index.js";
  import { t } from "$lib/i18n/index.js";
</script>

<svelte:head>
  <title>{t("app.name")} — {t("app.commune")}</title>
</svelte:head>

<div class="home">
  <TopBar activeNav="events" />

  <main class="home__main">
    <p class="t-small home__org">{t("pub.org")}</p>

    <SignPanel variant="public-title">
      <h1 class="t-h1">{t("app.name")}</h1>
      <p class="t-body-lg">{t("pub.index.title")}</p>
    </SignPanel>

    <nav class="home__links" aria-label={t("events.title")}>
      <a class="home__row" href={resolve("/(public)/evenements")}>
        <span class="t-h3">{t("pub.index.title")}</span>
        <span class="t-small home__meta">{t("pub.org")}</span>
      </a>
      <a class="home__row" href={resolve("/(staff)/app/evenements/[id]", { id: "demo" })}>
        <span class="t-h3">Brocante de printemps</span>
        <span class="t-small home__meta">{t("nav.events")}</span>
      </a>
      <a class="home__row" href={resolve("/(staff)/app/evenements")}>
        <span class="t-h3">{t("events.title")}</span>
        <span class="t-small home__meta">{t("app.commune")}</span>
      </a>
      <a class="home__row" href={resolve("/(staff)/connexion")}>
        <span class="t-h3">{t("auth.title")}</span>
        <span class="t-small home__meta">{t("nav.account")}</span>
      </a>
    </nav>

    <p class="t-small home__muted">{t("pub.disclaimer")}</p>
    <p class="t-micro home__muted">{t("map.attribution")}</p>
  </main>
</div>

<style>
  .home {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .home__main {
    max-width: 640px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .home__org,
  .home__meta,
  .home__muted {
    color: var(--c-slate-2);
  }

  .home__links {
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-left: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
  }

  .home__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--s-4);
    min-height: var(--touch-target);
    padding: var(--s-4);
    border-bottom: 1px solid var(--c-line);
    color: var(--c-slate);
    text-decoration: none;
  }

  .home__row:hover {
    background-color: var(--c-stone);
  }
</style>
