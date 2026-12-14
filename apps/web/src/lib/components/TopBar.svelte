<script module lang="ts">
  export type StaffNavKey = "events" | "corrections" | "settings";
</script>

<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { t } from "$lib/i18n/index.js";

  interface Props {
    activeNav?: StaffNavKey;
    userName?: string;
    class?: string;
  }

  interface PageUser {
    name?: string;
    email?: string;
    role?: string;
  }

  const { activeNav = "events", userName, class: className = "" }: Props = $props();

  let menuOpen = $state(false);
  let signingOut = $state(false);

  const pageData = $derived(
    (page.data ?? {}) as { user?: PageUser | null; csrfToken?: string | null },
  );
  const currentUser = $derived(pageData.user ?? null);
  const displayName = $derived(currentUser?.name ?? userName ?? null);

  const homeUrl = resolve("/");
  const eventsUrl = resolve("/(staff)/app/evenements");
  const correctionsUrl = resolve("/(staff)/app/corrections");
  const settingsUrl = resolve("/(staff)/app/reglages");
  const loginUrl = resolve("/(staff)/connexion");

  function toggleMenu(): void {
    menuOpen = !menuOpen;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && menuOpen) {
      menuOpen = false;
    }
  }

  async function handleSignOut(): Promise<void> {
    if (signingOut) return;
    signingOut = true;
    try {
      const headers: Record<string, string> = {};
      if (pageData.csrfToken) {
        headers["x-csrf-token"] = pageData.csrfToken;
      }
      await fetch("/api/auth/logout", { method: "POST", headers });
    } finally {
      menuOpen = false;
      signingOut = false;
      await goto(loginUrl, { invalidateAll: true });
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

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
    {#if displayName}
      <div class="topbar__menu-wrap">
        <button
          type="button"
          class="topbar__user-btn t-small"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={toggleMenu}
        >
          <span>{displayName}</span>
          <span aria-hidden="true">▾</span>
        </button>
        {#if menuOpen}
          <div class="topbar__menu" role="menu">
            {#if currentUser?.email}
              <p class="topbar__menu-meta t-small">{currentUser.email}</p>
            {/if}
            <a
              class="topbar__menu-item t-small"
              role="menuitem"
              href={loginUrl}
              onclick={() => {
                menuOpen = false;
              }}
            >
              {t("auth.title")}
            </a>
            {#if currentUser}
              <button
                type="button"
                class="topbar__menu-item topbar__menu-item--button t-small"
                role="menuitem"
                disabled={signingOut}
                onclick={handleSignOut}
              >
                {t("nav.signout")}
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {:else}
      <a class="topbar__link" href={loginUrl}>{t("auth.title")}</a>
    {/if}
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

  .topbar__menu-wrap {
    position: relative;
  }

  .topbar__user-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    min-height: var(--touch-target);
    padding: 0 var(--s-2);
    background: transparent;
    border: 0;
    border-radius: var(--r-control);
    color: var(--c-slate);
    font-weight: 500;
    cursor: pointer;
  }

  .topbar__user-btn:hover {
    background-color: var(--c-stone);
  }

  .topbar__menu {
    position: absolute;
    top: calc(100% + var(--s-1));
    right: 0;
    min-width: 220px;
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    box-shadow: var(--shadow-float);
    z-index: 40;
    display: flex;
    flex-direction: column;
  }

  .topbar__menu-meta {
    padding: var(--s-2) var(--s-3);
    color: var(--c-slate-2);
    border-bottom: 1px solid var(--c-line);
    word-break: break-word;
  }

  .topbar__menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    color: var(--c-slate);
    text-decoration: none;
    text-align: left;
  }

  .topbar__menu-item--button {
    background: transparent;
    border: 0;
    border-top: 1px solid var(--c-line);
    cursor: pointer;
  }

  .topbar__menu-item:hover {
    background-color: var(--c-stone);
  }
</style>
