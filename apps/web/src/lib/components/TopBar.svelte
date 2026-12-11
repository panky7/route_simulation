<script module lang="ts">
  export type StaffNavKey = "events" | "corrections" | "settings";
</script>

<script lang="ts">
  import { resolve } from "$app/paths";
  import { t } from "$lib/i18n/index.js";

  interface Props {
    activeNav?: StaffNavKey;
    userName?: string;
    class?: string;
  }

  const { activeNav = "events", userName = "Agnès", class: className = "" }: Props = $props();

  const homeUrl = resolve("/");
  const eventsUrl = resolve("/(staff)/app/evenements");
  const correctionsUrl = resolve("/(staff)/app/corrections");
  const settingsUrl = resolve("/(staff)/app/reglages");
</script>

<header class="topbar {className}">
  <div class="topbar__left">
    <a class="topbar__brand" href={homeUrl}>
      <span class="topbar__app t-h3">{t("app.name")}</span>
      <span class="topbar__commune t-small">{t("app.commune")}</span>
    </a>
  </div>

  <nav class="topbar__nav" aria-label={t("app.name")}>
    <a
      class="topbar__link {activeNav === 'events' ? 'topbar__link--active' : ''}"
      href={eventsUrl}
      aria-current={activeNav === "events" ? "page" : undefined}
    >
      {t("nav.events")}
    </a>
    <a
      class="topbar__link {activeNav === 'corrections' ? 'topbar__link--active' : ''}"
      href={correctionsUrl}
      aria-current={activeNav === "corrections" ? "page" : undefined}
    >
      {t("nav.corrections")}
    </a>
    <a
      class="topbar__link {activeNav === 'settings' ? 'topbar__link--active' : ''}"
      href={settingsUrl}
      aria-current={activeNav === "settings" ? "page" : undefined}
    >
      {t("nav.settings")}
    </a>
  </nav>

  <div class="topbar__user">
    <span class="t-small topbar__username">{userName}</span>
  </div>
</header>

<style>
  .topbar {
    display: flex;
    align-items: stretch;
    justify-content: space-between;
    gap: var(--s-4);
    height: var(--topbar-h);
    padding: 0 var(--s-4);
    background-color: var(--c-paper);
    border-bottom: 1px solid var(--c-line);
    color: var(--c-slate);
    flex-shrink: 0;
  }

  .topbar__left {
    display: flex;
    align-items: center;
  }

  .topbar__brand {
    display: inline-flex;
    align-items: baseline;
    gap: var(--s-2);
    min-height: var(--touch-target);
    padding: 0 var(--s-1);
    color: var(--c-slate);
    text-decoration: none;
  }

  .topbar__app {
    color: var(--c-slate);
  }

  .topbar__commune {
    color: var(--c-slate-2);
  }

  .topbar__nav {
    display: flex;
    align-items: stretch;
    gap: var(--s-6);
    margin-left: auto;
    margin-right: var(--s-6);
  }

  .topbar__link {
    display: inline-flex;
    align-items: center;
    min-height: var(--touch-target);
    padding: 0 var(--s-1);
    color: var(--c-slate-2);
    text-decoration: none;
    font: var(--t-small);
    font-weight: 500;
    border-bottom: 2px solid transparent;
  }

  .topbar__link:hover {
    color: var(--c-slate);
  }

  .topbar__link--active {
    color: var(--c-slate);
    font-weight: 700;
    border-bottom-color: var(--c-slate);
  }

  .topbar__user {
    display: flex;
    align-items: center;
  }

  .topbar__username {
    color: var(--c-slate);
    font-weight: 500;
  }
</style>
