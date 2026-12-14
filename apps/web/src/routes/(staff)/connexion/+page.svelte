<script lang="ts">
  import { page } from "$app/state";
  import { Button } from "$lib/components/index.js";
  import { t } from "$lib/i18n/index.js";

  let email = $state("");
  let submitting = $state(false);
  let sentMessage = $state<string | null>(null);
  let previewLoginUrl = $state<string | null>(null);
  let errorMessage = $state<string | null>(null);

  const expiredFromQuery = $derived(page.url.searchParams.get("error") === "expired");
  const nextPath = $derived(page.url.searchParams.get("next"));
  const displayError = $derived(errorMessage ?? (expiredFromQuery ? t("auth.expired") : null));

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!email.trim() || submitting) return;

    submitting = true;
    errorMessage = null;
    sentMessage = null;
    previewLoginUrl = null;

    try {
      const response = await fetch("/api/auth/request-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        code?: string;
        message?: string;
        previewLoginUrl?: string;
      };

      if (response.ok && payload.ok) {
        sentMessage = payload.message ?? t("auth.sent", { email: email.trim() });
        previewLoginUrl = payload.previewLoginUrl ?? null;
      } else if (response.status === 429 || payload.code === "RATE_LIMITED") {
        errorMessage = t("auth.ratelimit");
      } else if (response.status === 404 || payload.code === "UNKNOWN_EMAIL") {
        errorMessage = t("auth.unknown");
      } else {
        errorMessage = payload.message ?? t("auth.unknown");
      }
    } catch {
      errorMessage = t("auth.unknown");
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:head>
  <title>{t("auth.title")} — {t("app.name")}</title>
</svelte:head>

<div class="auth-page">
  <main class="auth-panel">
    <header class="auth-brand">
      <span class="t-h2">{t("app.name")}</span>
      <span class="t-small auth-commune">{t("app.commune")}</span>
    </header>

    <h1 class="t-h1 auth-title">{t("auth.title")}</h1>

    {#if sentMessage}
      <div class="auth-notice auth-notice--ok" role="status" aria-live="polite">
        <p class="t-body">{sentMessage}</p>
        {#if previewLoginUrl}
          <p class="t-small auth-preview-link">
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a href={previewLoginUrl} rel="external">{t("auth.title")} →</a>
          </p>
        {/if}
      </div>
    {/if}

    {#if displayError}
      <div id="auth-error" class="auth-notice auth-notice--error" role="alert">
        <p class="t-body">{displayError}</p>
      </div>
    {/if}

    <form class="auth-form" onsubmit={handleSubmit} novalidate>
      <div class="auth-field">
        <label class="auth-label t-small" for="auth-email">{t("auth.email.label")}</label>
        <input
          id="auth-email"
          name="email"
          type="email"
          autocomplete="email"
          required
          class="auth-input"
          bind:value={email}
          aria-invalid={displayError ? "true" : undefined}
          aria-describedby={displayError ? "auth-error" : undefined}
        />
      </div>

      <Button type="submit" variant="primary" fullWidth disabled={submitting || !email.trim()}>
        {t("auth.submit")}
      </Button>
    </form>
  </main>
</div>

<style>
  .auth-page {
    min-height: 100dvh;
    background-color: var(--c-stone);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--s-6);
  }

  .auth-panel {
    width: 100%;
    max-width: 420px;
    padding: var(--s-8) var(--s-6);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .auth-brand {
    display: flex;
    align-items: baseline;
    gap: var(--s-2);
  }

  .auth-commune {
    color: var(--c-slate-2);
  }

  .auth-title {
    color: var(--c-slate);
  }

  .auth-notice {
    padding: var(--s-3) var(--s-4);
    background-color: var(--c-stone);
    border-left: 4px solid var(--c-green);
  }

  .auth-notice--ok {
    border-left-color: var(--c-green);
    color: var(--c-slate);
  }

  .auth-preview-link {
    margin-top: var(--s-2);
  }

  .auth-preview-link a {
    color: var(--c-river);
    font-weight: 600;
  }

  .auth-notice--error {
    border-left-color: var(--c-red);
    color: var(--c-red);
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
    border-bottom: 1px solid var(--c-line);
  }

  .auth-form {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }

  .auth-field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .auth-label {
    color: var(--c-slate);
    font-weight: 500;
  }

  .auth-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }
</style>
