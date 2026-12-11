<script lang="ts">
  import { formatDistanceFr, t } from "../../../lib/i18n/index.js";
  import type { PageData } from "./$types.js";

  interface Props {
    data: PageData;
  }

  const { data }: Props = $props();
</script>

<svelte:head>
  <title>{data.event.name} — {t("app.name")}</title>
</svelte:head>

<div class="print-sheet print-sheet--{data.format}">
  <header class="print-header">
    <div class="print-header__left">
      <p class="print-arrete">
        {t("export.pdf.heading", { number: data.event.arreteNumber ?? "____" })}
      </p>
      <h1 class="print-title">{data.event.name}</h1>
      <p class="print-dates">{data.event.dateRange}</p>
    </div>
    <div class="print-header__right">
      <p class="print-org">{t("pub.org")}</p>
      <p class="print-version">{data.versionStamp}</p>
      <p class="print-data-date">{t("data.date", { date: data.dataDate })}</p>
    </div>
  </header>

  {#if data.format === "signs"}
    <main class="signs-grid">
      {#if data.signCards.length === 0}
        <p class="empty-note">{t("alert.none")}</p>
      {:else}
        {#each data.signCards as card (card.sign.key)}
          <article class="sign-card">
            <div class="sign-card__meta">
              <div class="sign-card__number">#{card.sign.number}</div>
              <div>
                <h2 class="sign-card__type">{t(`sign.type.${card.sign.type}`)}</h2>
                <p class="sign-card__street">{card.sign.street}</p>
                <p class="sign-card__label">{card.sign.label}</p>
                <p class="sign-card__facing">
                  {t("sign.facing", { direction: `${Math.round(card.sign.facingDeg)}°` })}
                </p>
              </div>
            </div>
            <div class="sign-card__map">
              <!-- eslint-disable-next-line svelte/no-at-html-tags -->
              {@html card.miniMapSvg}
            </div>
          </article>
        {/each}
      {/if}
    </main>
  {:else}
    <main class="annexe-body">
      <section class="annexe-map" aria-label={t("export.legend")}>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html data.mainMapSvg}
      </section>

      <aside class="annexe-sidebar">
        <section class="sidebar-block">
          <h2>{t("export.legend")}</h2>
          <ul class="legend-list">
            <li>
              <span class="swatch swatch--closure" aria-hidden="true"></span>
              <span>{t("export.legend.closure")}</span>
            </li>
            <li>
              <span class="swatch swatch--oneway" aria-hidden="true"></span>
              <span>{t("export.legend.oneway")}</span>
            </li>
            <li>
              <span class="swatch swatch--detour" aria-hidden="true"></span>
              <span>{t("export.legend.detour")}</span>
            </li>
            <li>
              <span class="swatch swatch--sign" aria-hidden="true">1</span>
              <span>{t("export.legend.sign")}</span>
            </li>
          </ul>
        </section>

        <section class="sidebar-block">
          <h2>{t("pub.closed.title")}</h2>
          <ul class="plain-list">
            {#each data.closures as closure (closure.id)}
              <li>
                <strong>{closure.label}</strong>
                <span> — {closure.window}</span>
                {#if closure.exceptions.length > 0}
                  <span>{t("pub.closed.except", { list: closure.exceptions.join(", ") })}</span>
                {/if}
              </li>
            {/each}
          </ul>
        </section>

        {#if data.detours.length > 0}
          <section class="sidebar-block">
            <h2>{t("step.detours")}</h2>
            <ul class="plain-list">
              {#each data.detours as detour (`${detour.from}-${detour.to}`)}
                <li>
                  <strong>{t("detour.row", { from: detour.from, to: detour.to })}</strong>
                  <span>
                    ({formatDistanceFr(detour.deltaM)}, +{detour.deltaMin}&nbsp;min)
                  </span>
                  {#if detour.streets.length > 0}
                    <div class="detour-via">
                      {t("detour.via", { streets: detour.streets.slice(0, 4).join(", ") })}
                    </div>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </aside>
    </main>
  {/if}

  <footer class="print-footer">
    <span>{t("map.attribution")} · {t("pub.disclaimer")}</span>
  </footer>
</div>

<style>
  /* Greyscale-safe print sheet per specs/design.md §5.7 (pure #000000 for slate) */
  .print-sheet {
    background: #ffffff;
    color: #000000;
    font-family: var(--font-body, Arial, sans-serif);
    padding: 16px;
    max-width: 1400px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .print-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #000000;
    padding-bottom: 8px;
    gap: 16px;
  }

  .print-arrete {
    margin: 0 0 2px 0;
    font-size: 13px;
    font-weight: 700;
  }

  .print-title {
    margin: 0;
    font-family: var(--font-display, Arial, sans-serif);
    font-size: 22px;
    font-weight: 700;
  }

  .print-dates {
    margin: 4px 0 0 0;
    font-size: 14px;
  }

  .print-header__right {
    text-align: right;
    font-size: 12px;
  }

  .print-header__right p {
    margin: 0 0 2px 0;
  }

  .print-org {
    font-weight: 700;
  }

  .annexe-body {
    display: grid;
    grid-template-columns: 7fr 3fr;
    gap: 16px;
    align-items: start;
  }

  .annexe-map {
    border: 1.5px solid #000000;
    background: #ffffff;
    line-height: 0;
  }

  .annexe-map :global(svg) {
    width: 100%;
    height: auto;
    display: block;
  }

  .annexe-sidebar {
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: 12px;
  }

  .sidebar-block h2 {
    margin: 0 0 6px 0;
    font-family: var(--font-display, Arial, sans-serif);
    font-size: 14px;
    font-weight: 700;
    border-bottom: 1px solid #000000;
    padding-bottom: 3px;
  }

  .legend-list,
  .plain-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .legend-list li {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .swatch {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 12px;
    flex-shrink: 0;
    border: 1.5px solid #000000;
    font-size: 10px;
    font-weight: 700;
  }

  .swatch--closure {
    background: repeating-linear-gradient(45deg, #000000, #000000 3px, #ffffff 3px, #ffffff 6px);
  }

  .swatch--oneway {
    background: repeating-linear-gradient(90deg, #000000, #000000 5px, #ffffff 5px, #ffffff 9px);
  }

  .swatch--detour {
    background: #d9d9d9;
  }

  .swatch--sign {
    width: 20px;
    height: 20px;
    border-radius: 3px;
    background: #ffffff;
  }

  .detour-via {
    color: #333333;
    font-size: 11px;
  }

  .signs-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
  }

  .sign-card {
    border: 1.5px solid #000000;
    padding: 10px;
    display: flex;
    justify-content: space-between;
    gap: 10px;
    break-inside: avoid;
  }

  .sign-card__meta {
    display: flex;
    gap: 10px;
    font-size: 12px;
  }

  .sign-card__number {
    font-family: var(--font-display, Arial, sans-serif);
    font-size: 16px;
    font-weight: 700;
    border: 2px solid #000000;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .sign-card__type {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
  }

  .sign-card__street,
  .sign-card__label,
  .sign-card__facing {
    margin: 2px 0 0 0;
  }

  .sign-card__map {
    width: 160px;
    flex-shrink: 0;
    border: 1px solid #000000;
    line-height: 0;
  }

  .sign-card__map :global(svg) {
    width: 100%;
    height: auto;
  }

  .print-footer {
    border-top: 1px solid #000000;
    padding-top: 6px;
    font-size: 11px;
  }

  @media print {
    .print-sheet {
      padding: 0;
      max-width: none;
    }
  }
</style>
