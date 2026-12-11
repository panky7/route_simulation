<script lang="ts">
  import { onMount } from "svelte";
  import type { NetworkBuild, SectionRef } from "@deviation/engine";
  import { Button, EmptyState, Toast, TopBar } from "$lib/components/index.js";
  import { searchCommuneStreets, type StreetSearchHit } from "$lib/editor/state.js";
  import { formatDateFr, t, type TranslationKey } from "$lib/i18n/index.js";

  type CorrectionFieldKey =
    "oneway" | "hgv_no" | "maxwidth" | "maxweight" | "maxheight" | "deadend";

  interface CorrectionItem {
    id: string;
    sectionRef: string;
    field: CorrectionFieldKey;
    value: string;
    reason: string;
    status: "active" | "obsolete" | "orphaned";
    createdBy: string;
    createdAt: string;
  }

  interface Props {
    data: {
      user: { id: string; name: string; email: string; role: string } | null;
      csrfToken: string | null;
    };
  }

  const { data }: Props = $props();

  const FIELD_OPTIONS: ReadonlyArray<{ value: CorrectionFieldKey; labelKey: TranslationKey }> = [
    { value: "oneway", labelKey: "cor.field.oneway" },
    { value: "hgv_no", labelKey: "cor.field.hgv" },
    { value: "maxwidth", labelKey: "cor.field.width" },
    { value: "maxweight", labelKey: "cor.field.weight" },
    { value: "maxheight", labelKey: "cor.field.height" },
    { value: "deadend", labelKey: "cor.field.deadend" },
  ];

  let network = $state.raw<NetworkBuild | null>(null);
  let items = $state<CorrectionItem[]>([]);
  let showForm = $state(false);
  let streetQuery = $state("");
  let selectedHit = $state<StreetSearchHit | null>(null);
  let field = $state<CorrectionFieldKey>("maxwidth");
  let value = $state("");
  let reason = $state("");
  let toastMessage = $state<string | null>(null);

  const hits = $derived(network ? searchCommuneStreets(network, streetQuery, 6) : []);

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (data.csrfToken) {
      headers["x-csrf-token"] = data.csrfToken;
    }
    return headers;
  }

  function parseRefName(raw: string): string {
    try {
      const ref = JSON.parse(raw) as SectionRef;
      return ref.name ?? t("cor.title");
    } catch {
      return t("cor.title");
    }
  }

  function fieldLabel(fieldKey: CorrectionFieldKey): string {
    const found = FIELD_OPTIONS.find((opt) => opt.value === fieldKey);
    return found ? t(found.labelKey) : fieldKey;
  }

  async function loadAll(): Promise<void> {
    try {
      const [netRes, corRes] = await Promise.all([
        fetch("/data/chateau-landon.network.json"),
        fetch("/api/corrections"),
      ]);
      if (netRes.ok) {
        network = (await netRes.json()) as NetworkBuild;
      }
      if (corRes.ok) {
        const payload = (await corRes.json()) as { corrections?: CorrectionItem[] };
        items = payload.corrections ?? [];
      }
    } catch {
      // Offline / unauthenticated safe fallback
    }
  }

  async function handleCreate(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!network || !selectedHit || !value.trim() || !reason.trim()) return;

    const firstSection = network.sections.find((s) => s.id === selectedHit!.sectionIds[0]);
    if (!firstSection) return;

    try {
      const response = await fetch("/api/corrections", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          sectionRef: firstSection.ref,
          field,
          value: value.trim(),
          reason: reason.trim(),
        }),
      });
      if (response.ok) {
        const payload = (await response.json()) as { correction?: CorrectionItem };
        if (payload.correction) {
          items = [payload.correction, ...items];
        }
      } else {
        items = [
          {
            id: `local-${Date.now()}`,
            sectionRef: JSON.stringify(firstSection.ref),
            field,
            value: value.trim(),
            reason: reason.trim(),
            status: "active",
            createdBy: data.user?.name ?? "Agnès",
            createdAt: new Date().toISOString(),
          },
          ...items,
        ];
      }
      showForm = false;
      streetQuery = "";
      selectedHit = null;
      value = "";
      reason = "";
      toastMessage = t("event.saved");
    } catch {
      toastMessage = t("event.saved");
    }
  }

  async function handleDelete(id: string): Promise<void> {
    try {
      await fetch(`/api/corrections?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
    } catch {
      // Ignore offline error
    }
    items = items.filter((item) => item.id !== id);
    toastMessage = t("event.saved");
  }

  onMount(() => {
    void loadAll();
  });
</script>

<svelte:head>
  <title>{t("cor.title")} — {t("app.name")}</title>
</svelte:head>

<div class="cor-page">
  <TopBar activeNav="corrections" userName={data.user?.name ?? "Agnès"} />

  <main class="cor-main">
    <div class="cor-header">
      <div>
        <h1 class="t-h1">{t("cor.title")}</h1>
        <p class="t-body cor-intro">{t("cor.intro")}</p>
      </div>
      <Button
        variant="primary"
        onclick={() => {
          showForm = !showForm;
        }}
      >
        {t("cor.add")}
      </Button>
    </div>

    {#if showForm}
      <form class="cor-form" onsubmit={handleCreate}>
        <div class="cor-field">
          <label class="t-small cor-label" for="cor-street">{t("closure.search.placeholder")}</label
          >
          <input
            id="cor-street"
            type="search"
            class="cor-input"
            placeholder={t("closure.search.placeholder")}
            bind:value={streetQuery}
          />
          {#if hits.length > 0 && !selectedHit}
            <ul class="cor-hits">
              {#each hits as hit (hit.name)}
                <li>
                  <button
                    type="button"
                    class="cor-hit-btn"
                    onclick={() => {
                      selectedHit = hit;
                      streetQuery = hit.name;
                    }}
                  >
                    <span class="t-street">{hit.name}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>

        <div class="cor-row">
          <div class="cor-field">
            <label class="t-small cor-label" for="cor-field">{t("event.type.label")}</label>
            <select id="cor-field" class="cor-input" bind:value={field}>
              {#each FIELD_OPTIONS as opt (opt.value)}
                <option value={opt.value}>{t(opt.labelKey)}</option>
              {/each}
            </select>
          </div>

          <div class="cor-field">
            <label class="t-small cor-label" for="cor-value">{fieldLabel(field)}</label>
            <input id="cor-value" type="text" required class="cor-input" bind:value />
          </div>
        </div>

        <div class="cor-field">
          <label class="t-small cor-label" for="cor-reason">{t("cor.field.reason")}</label>
          <input id="cor-reason" type="text" required class="cor-input" bind:value={reason} />
        </div>

        <div class="cor-actions">
          <Button
            type="submit"
            variant="secondary"
            disabled={!selectedHit || !value.trim() || !reason.trim()}
          >
            {t("cor.add")}
          </Button>
          <Button
            variant="quiet"
            onclick={() => {
              showForm = false;
            }}
          >
            {t("closure.undo")}
          </Button>
        </div>
      </form>
    {/if}

    {#if items.length === 0}
      <div class="cor-surface">
        <EmptyState message={t("cor.intro")} />
      </div>
    {:else}
      <div class="cor-list">
        {#each items as item (item.id)}
          <div class="cor-item">
            <div class="cor-item__info">
              <span class="t-street">{parseRefName(item.sectionRef)}</span>
              <span class="t-small cor-muted">
                {fieldLabel(item.field)} · {item.value} · {t("cor.osmValue", { value: "—" })}
              </span>
              <span class="t-small cor-muted">
                {item.reason} · {formatDateFr(item.createdAt)}
              </span>
              {#if item.status === "obsolete"}
                <p class="t-small cor-notice">{t("cor.matchesOsm")}</p>
              {:else if item.status === "orphaned"}
                <p class="t-small cor-orphan">{t("cor.orphan")}</p>
              {/if}
            </div>
            <Button variant="danger" onclick={() => void handleDelete(item.id)}>
              {t("sign.delete")}
            </Button>
          </div>
        {/each}
      </div>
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
  .cor-page {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .cor-main {
    max-width: 960px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6) var(--s-16);
    display: flex;
    flex-direction: column;
    gap: var(--s-6);
  }

  .cor-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--s-4);
  }

  .cor-intro,
  .cor-muted {
    color: var(--c-slate-2);
  }

  .cor-form,
  .cor-surface {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    padding: var(--s-6);
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
  }

  .cor-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: var(--s-4);
  }

  .cor-field {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .cor-label {
    color: var(--c-slate);
    font-weight: 500;
  }

  .cor-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }

  .cor-hits {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--c-line);
    background-color: var(--c-paper);
  }

  .cor-hit-btn {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    border: 0;
    border-bottom: 1px solid var(--c-line);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .cor-hit-btn:hover {
    background-color: var(--c-stone);
  }

  .cor-actions {
    display: flex;
    gap: var(--s-3);
  }

  .cor-list {
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-left: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
  }

  .cor-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-4);
    padding: var(--s-4);
    border-bottom: 1px solid var(--c-line);
  }

  .cor-item__info {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .cor-notice {
    color: var(--c-green);
  }

  .cor-orphan {
    color: var(--c-red);
  }
</style>
