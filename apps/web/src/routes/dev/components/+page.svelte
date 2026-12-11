<script lang="ts">
  import {
    Button,
    EmptyState,
    Icons,
    SegmentedControl,
    SignPanel,
    StatusBadge,
    StreetRow,
    Toast,
    WarningRow,
    type DomainIconName,
    type SegmentOption,
  } from "$lib/components/index.js";
  import {
    EVENT_STATUSES,
    formatAddedTimeFr,
    formatDateFr,
    formatDateRangeFr,
    formatDistanceFr,
    formatShortDateFr,
    formatSingleDayFr,
    formatTimeFr,
    t,
    type TranslationKey,
  } from "$lib/i18n/index.js";

  const profileOptions: readonly SegmentOption[] = [
    { value: "car", label: t("profile.car") },
    { value: "hgv", label: t("profile.hgv") },
    { value: "emergency", label: t("profile.emergency") },
  ];

  let selectedProfile = $state("car");
  let selectedStreetId = $state<string>("liberation");
  let warningChecked = $state(false);
  let warningComment = $state("");
  let liveToastMessage = $state<string | null>(null);
  let liveToastUndoable = $state(false);

  const sampleStart = "2027-06-12T04:00:00Z";
  const sampleEnd = "2027-06-12T17:00:00Z";
  const sampleRangeEnd = "2027-06-14T17:00:00Z";
  const sampleWindow = `${formatTimeFr(sampleStart)} – ${formatTimeFr(sampleEnd)}`;

  const sampleStreets = [
    {
      id: "liberation",
      name: "Rue de la Libération",
      windowText: sampleWindow,
      exceptionsText: t("closure.exceptions.riverains").toLocaleLowerCase("fr-FR"),
    },
    {
      id: "marche",
      name: "Place du Marché",
      windowText: sampleWindow,
      exceptionsText: t("closure.exceptions.secours").toLocaleLowerCase("fr-FR"),
    },
    {
      id: "bourgogne",
      name: "Rue du Faubourg de Bourgogne",
      windowText: sampleWindow,
      exceptionsText: `${t("closure.exceptions.riverains").toLocaleLowerCase("fr-FR")}, ${t("closure.exceptions.bus").toLocaleLowerCase("fr-FR")}`,
    },
  ] as const;

  const iconItems: ReadonlyArray<{ name: DomainIconName; labelKey: TranslationKey }> = [
    { name: "barrier", labelKey: "sign.type.barree" },
    { name: "detour-arrow", labelKey: "sign.type.deviation" },
    { name: "heavy-vehicle", labelKey: "profile.hgv" },
    { name: "bus", labelKey: "closure.exceptions.bus" },
    { name: "fire-engine", labelKey: "profile.emergency" },
    { name: "school", labelKey: "set.places" },
    { name: "ehpad", labelKey: "set.places" },
    { name: "health-cross", labelKey: "set.station" },
  ];

  function triggerToast(message: string, undoable = false): void {
    liveToastMessage = message;
    liveToastUndoable = undoable;
  }
</script>

<svelte:head>
  <title>{t("app.name")} — {t("app.commune")}</title>
</svelte:head>

<div class="showcase">
  <header class="showcase__topbar">
    <div class="showcase__brand">
      <span class="t-h3">{t("app.name")}</span>
      <span class="t-small showcase__commune">{t("app.commune")}</span>
    </div>
    <span class="t-small showcase__commune">
      {t("data.date", { date: formatDateFr("2026-12-01T12:00:00Z") })}
    </span>
  </header>

  <main class="showcase__main">
    <h1 class="t-h1 showcase__title">{t("app.name")} — {t("pub.org")}</h1>

    <!-- SignPanel variants -->
    <section class="showcase__section" aria-labelledby="sec-signs">
      <h2 id="sec-signs" class="t-h2">{t("step.signs")}</h2>

      <div class="showcase__block">
        <SignPanel variant="public-title">
          <span class="t-h1">Brocante de printemps</span>
          <span class="t-body-lg">{formatSingleDayFr(sampleStart, sampleEnd)}</span>
        </SignPanel>
      </div>

      <div class="showcase__row">
        <SignPanel variant="date-chip">
          {formatShortDateFr(sampleStart)}
        </SignPanel>

        <SignPanel variant="marker">
          <Icons name="detour-arrow" size={16} />
          <span class="t-figure">1</span>
        </SignPanel>

        <SignPanel variant="marker">
          <span class="t-figure">2</span>
        </SignPanel>
      </div>
    </section>

    <!-- Buttons (strictly ONE yellow primary button on the page) -->
    <section class="showcase__section" aria-labelledby="sec-actions">
      <h2 id="sec-actions" class="t-h2">{t("wf.publish")}</h2>
      <div class="showcase__row">
        <Button variant="primary" onclick={() => triggerToast(t("wf.published"))}>
          {t("calc.run")}
        </Button>
        <Button variant="secondary" onclick={() => triggerToast(t("event.saved"))}>
          {t("events.duplicate")}
        </Button>
        <Button variant="quiet" onclick={() => triggerToast(t("alert.show"))}>
          {t("alert.show")}
        </Button>
        <Button variant="danger" onclick={() => triggerToast(t("wf.cancelled"))}>
          {t("wf.cancel")}
        </Button>
        <Button variant="secondary" disabled>
          {t("wf.send")}
        </Button>
      </div>
    </section>

    <!-- SegmentedControl -->
    <section class="showcase__section" aria-labelledby="sec-profiles">
      <h2 id="sec-profiles" class="t-h2">{t("step.detours")}</h2>
      <div class="showcase__narrow">
        <SegmentedControl
          options={profileOptions}
          bind:value={selectedProfile}
          ariaLabel={t("step.detours")}
        />
      </div>
    </section>

    <!-- StatusBadge (all 7 statuses) -->
    <section class="showcase__section" aria-labelledby="sec-statuses">
      <h2 id="sec-statuses" class="t-h2">{t("events.title")}</h2>
      <ul class="showcase__status-list">
        {#each EVENT_STATUSES as status (status)}
          <li>
            <StatusBadge {status} />
          </li>
        {/each}
      </ul>
    </section>

    <!-- StreetRow -->
    <section class="showcase__section" aria-labelledby="sec-streets">
      <h2 id="sec-streets" class="t-h2">{t("step.closures")}</h2>
      <div class="showcase__list">
        {#each sampleStreets as street (street.id)}
          <StreetRow
            streetName={street.name}
            windowText={street.windowText}
            exceptionsText={street.exceptionsText}
            selected={selectedStreetId === street.id}
            onclick={() => {
              selectedStreetId = street.id;
            }}
          >
            {#snippet actions()}
              <Button variant="quiet" onclick={() => triggerToast(t("closure.removed"), true)}>
                {t("closure.remove")}
              </Button>
            {/snippet}
          </StreetRow>
        {/each}
      </div>
    </section>

    <!-- WarningRow (blocking & check) -->
    <section class="showcase__section" aria-labelledby="sec-alerts">
      <h2 id="sec-alerts" class="t-h2">{t("step.alerts")}</h2>
      <div class="showcase__list">
        <WarningRow
          severity="blocking"
          title={t("alert.noRoute", { from: "D43 Nemours", to: "D43 Égreville" })}
          description={t("alert.cannotSend")}
          onShowOnMap={() => triggerToast(t("alert.show"))}
        />
        <WarningRow
          severity="check"
          title={t("alert.hgv.unknown", { street: "Rue du Faubourg de Bourgogne" })}
          bind:checked={warningChecked}
          bind:comment={warningComment}
          onShowOnMap={() => triggerToast(t("alert.show"))}
        />
      </div>
    </section>

    <!-- EmptyState -->
    <section class="showcase__section" aria-labelledby="sec-empty">
      <h2 id="sec-empty" class="t-h2">{t("events.filter.upcoming")}</h2>
      <div class="showcase__surface">
        <EmptyState
          message={t("closure.empty")}
          actionLabel={t("sign.add")}
          onAction={() => triggerToast(t("sign.move.hint"))}
        />
      </div>
    </section>

    <!-- Toast preview -->
    <section class="showcase__section" aria-labelledby="sec-toast">
      <h2 id="sec-toast" class="t-h2">{t("wf.published")}</h2>
      <div class="showcase__row">
        <Toast inline message={t("wf.published")} durationMs={0} />
        <Toast
          inline
          message={t("closure.removed")}
          actionLabel={t("closure.undo")}
          onAction={() => triggerToast(t("event.saved"))}
          durationMs={0}
        />
      </div>
    </section>

    <!-- Domain Icons -->
    <section class="showcase__section" aria-labelledby="sec-icons">
      <h2 id="sec-icons" class="t-h2">{t("export.legend")}</h2>
      <ul class="showcase__icon-list">
        {#each iconItems as item (item.name)}
          <li class="showcase__icon-item">
            <Icons name={item.name} size={20} />
            <span class="t-small">{t(item.labelKey)}</span>
          </li>
        {/each}
      </ul>
    </section>

    <!-- French formatters -->
    <section class="showcase__section" aria-labelledby="sec-formats">
      <h2 id="sec-formats" class="t-h2">{t("export.title")}</h2>
      <dl class="showcase__formats">
        <div class="showcase__format-row">
          <dt class="t-small">{t("event.start.label")}</dt>
          <dd class="t-figure">{formatSingleDayFr(sampleStart, sampleEnd)}</dd>
        </div>
        <div class="showcase__format-row">
          <dt class="t-small">{t("event.end.label")}</dt>
          <dd class="t-figure">{formatDateRangeFr(sampleStart, sampleRangeEnd)}</dd>
        </div>
        <div class="showcase__format-row">
          <dt class="t-small">{t("detour.load.title")}</dt>
          <dd class="t-figure">
            {formatDistanceFr(650)} · {formatDistanceFr(1400)} · {formatAddedTimeFr(90)} ·
            {formatAddedTimeFr(180)}
          </dd>
        </div>
      </dl>
      <p class="t-small showcase__muted">{t("pub.disclaimer")}</p>
      <p class="t-micro showcase__muted">{t("map.attribution")}</p>
    </section>
  </main>

  <Toast
    message={liveToastMessage}
    actionLabel={liveToastUndoable ? t("closure.undo") : undefined}
    onAction={liveToastUndoable
      ? () => {
          liveToastMessage = null;
          liveToastUndoable = false;
        }
      : undefined}
    onDismiss={() => {
      liveToastMessage = null;
      liveToastUndoable = false;
    }}
  />
</div>

<style>
  .showcase {
    min-height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
  }

  .showcase__topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--topbar-h);
    padding: 0 var(--s-6);
    background-color: var(--c-paper);
    border-bottom: 1px solid var(--c-line);
  }

  .showcase__brand {
    display: flex;
    align-items: baseline;
    gap: var(--s-3);
  }

  .showcase__commune {
    color: var(--c-slate-2);
  }

  .showcase__main {
    max-width: 760px;
    margin: 0 auto;
    padding: var(--s-8) var(--s-6) var(--s-16);
    display: flex;
    flex-direction: column;
    gap: var(--s-8);
  }

  .showcase__title {
    color: var(--c-slate);
  }

  .showcase__section {
    display: flex;
    flex-direction: column;
    gap: var(--s-4);
    padding-top: var(--s-6);
    border-top: 1px solid var(--c-line);
  }

  .showcase__block {
    max-width: 520px;
  }

  .showcase__narrow {
    max-width: 400px;
  }

  .showcase__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-3);
  }

  .showcase__status-list {
    list-style: none;
    margin: 0;
    padding: var(--s-4);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4) var(--s-6);
  }

  .showcase__list {
    max-width: 480px;
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-left: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
  }

  .showcase__surface {
    max-width: 480px;
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
  }

  .showcase__icon-list {
    list-style: none;
    margin: 0;
    padding: var(--s-4);
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-4) var(--s-6);
  }

  .showcase__icon-item {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
  }

  .showcase__formats {
    margin: 0;
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
  }

  .showcase__format-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--s-2);
    padding: var(--s-3) var(--s-4);
    border-bottom: 1px solid var(--c-line);
  }

  .showcase__format-row dt {
    color: var(--c-slate-2);
  }

  .showcase__format-row dd {
    margin: 0;
    color: var(--c-slate);
  }

  .showcase__muted {
    color: var(--c-slate-2);
  }
</style>
