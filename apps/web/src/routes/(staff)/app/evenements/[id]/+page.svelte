<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { onDestroy, onMount } from "svelte";
  import type { Map as MapLibreMap, MapLayerMouseEvent } from "maplibre-gl";
  import "maplibre-gl/dist/maplibre-gl.css";
  import type { Gateway, LoadLevel, NetworkBuild, Place, ProfileResult } from "@deviation/engine";
  import {
    Button,
    EmptyState,
    SegmentedControl,
    StatusBadge,
    StreetRow,
    Toast,
    TopBar,
    WarningRow,
    type SegmentOption,
  } from "$lib/components/index.js";
  import { createDebouncer } from "$lib/editor/debounce.js";
  import {
    buildClosuresGeoJson,
    buildDetourDisplayRows,
    buildDetoursGeoJson,
    buildGatewaysGeoJson,
    buildHoverGeoJson,
    buildLoadStreetRows,
    buildNetworkIndex,
    buildPlacesGeoJson,
    buildSectionsGeoJson,
    computeBoundsForCoords,
    type DetourDisplayRow,
    type LoadStreetRow,
    type NetworkIndex,
  } from "$lib/editor/geojson.js";
  import {
    addStreetClosure,
    canRedo,
    canUndo,
    clickSectionClosure,
    createDemoClosures,
    createEditorState,
    extendClosureToSection,
    redoEditor,
    removeClosure,
    searchCommuneStreets,
    selectClosure,
    toClosureInputs,
    undoEditor,
    type EditorClosure,
    type EditorState,
    type EditorStep,
    type StreetSearchHit,
  } from "$lib/editor/state.js";
  import {
    formatAddedTimeFr,
    formatDateFr,
    formatDistanceFr,
    formatShortDateFr,
    formatTimeFr,
    t,
  } from "$lib/i18n/index.js";
  import { initMapLibre } from "$lib/map/browser.js";
  import { OVERLAY_LAYER_IDS, ensureOverlayLayers, updateOverlayData } from "$lib/map/layers.js";
  import { registerMapPatterns } from "$lib/map/patterns.js";
  import { CHATEAU_LANDON_CENTER, createBasemapStyle } from "$lib/map/style.js";
  import { createEngineWorkerClient, type EngineClient } from "$lib/worker/client.js";

  const EVENT_START = "2027-06-12T04:00:00Z";
  const EVENT_END = "2027-06-12T17:00:00Z";
  const EVENT_WINDOW_TEXT = `${formatTimeFr(EVENT_START)} – ${formatTimeFr(EVENT_END)}`;

  const eventId = $derived(page.params.id ?? "demo");
  const isDemo = $derived(eventId === "demo");
  const eventTitle = $derived(isDemo ? "Brocante de printemps" : t("events.new"));
  const eventShortSchedule = $derived(`${formatShortDateFr(EVENT_START)}, ${EVENT_WINDOW_TEXT}`);

  let mapContainer: HTMLDivElement | undefined = $state();
  let mapInstance: MapLibreMap | null = null;
  let mapReady = $state(false);
  let engineClient: EngineClient | null = null;

  let network = $state.raw<NetworkBuild | null>(null);
  let networkIndex = $state.raw<NetworkIndex | null>(null);
  let gateways = $state.raw<Gateway[]>([]);
  let places = $state.raw<Place[]>([]);

  let editorState = $state<EditorState>(createEditorState());
  let activeStep = $state<EditorStep>("closures");
  let selectedProfile = $state("car");

  let searchQuery = $state("");
  let searchActiveIndex = $state(0);
  let searchOpen = $state(false);

  let isCalculating = $state(false);
  let hasCalculated = $state(false);
  let calcOutdated = $state(false);
  let calcError = $state<string | null>(null);
  let carResult = $state.raw<ProfileResult | null>(null);
  let detourRows = $state.raw<DetourDisplayRow[]>([]);
  let loadRows = $state.raw<LoadStreetRow[]>([]);
  let selectedDetourIndex = $state<number | null>(null);

  let hoveredSectionId = $state<number | null>(null);
  let hoverTooltip = $state<{ x: number; y: number; name: string; lengthM: number } | null>(null);
  let legendOpen = $state(true);

  let liveAnnouncement = $state("");
  let toastMessage = $state<string | null>(null);
  let toastUndoable = $state(false);

  let animFrameId: number | null = null;

  const profileOptions: readonly SegmentOption[] = [
    { value: "car", label: t("profile.car") },
    { value: "hgv", label: t("profile.hgv"), disabled: true },
    { value: "emergency", label: t("profile.emergency"), disabled: true },
  ];

  const searchHits = $derived<StreetSearchHit[]>(
    network ? searchCommuneStreets(network, searchQuery, 8) : [],
  );

  const rdClosures = $derived(editorState.closures.filter((c) => c.isDepartmentalRoad));
  const noRoutePairs = $derived(carResult?.noRoute ?? []);
  const alertCount = $derived(noRoutePairs.length + rdClosures.length);
  const dataDateText = $derived(
    network ? t("data.date", { date: formatDateFr(network.osmTimestamp) }) : "",
  );

  const autoRecompute = createDebouncer(600, () => {
    void runCalculation(false);
  });

  function prefersReducedMotion(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function cancelDetourAnimation(): void {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  }

  function syncClosureLayers(): void {
    if (!mapInstance || !mapReady || !networkIndex) return;
    const { closuresFc, barriersFc } = buildClosuresGeoJson(
      networkIndex,
      editorState.closures,
      editorState.selectedClosureId,
    );
    updateOverlayData(mapInstance, {
      closures: closuresFc,
      closureBarriers: barriersFc,
    });
  }

  function syncHoverLayer(sectionId: number | null): void {
    if (!mapInstance || !mapReady || !networkIndex) return;
    updateOverlayData(mapInstance, {
      hover: buildHoverGeoJson(networkIndex, sectionId),
    });
  }

  function renderDetourLayersStatic(rows: readonly DetourDisplayRow[]): void {
    if (!mapInstance || !mapReady) return;
    const fc = buildDetoursGeoJson(rows, selectedDetourIndex);
    updateOverlayData(mapInstance, { detours: fc });
    if (mapInstance.getLayer(OVERLAY_LAYER_IDS.detoursChevrons)) {
      mapInstance.setPaintProperty(OVERLAY_LAYER_IDS.detoursChevrons, "icon-opacity", [
        "coalesce",
        ["get", "opacity"],
        1,
      ]);
    }
  }

  function animateDetoursDrawIn(rows: readonly DetourDisplayRow[]): void {
    cancelDetourAnimation();
    if (!mapInstance || !mapReady) return;

    if (rows.length === 0 || prefersReducedMotion()) {
      renderDetourLayersStatic(rows);
      return;
    }

    const drawDurationMs = 700;
    const staggerMs = 80;
    const chevronFadeMs = 160;
    const drawEndMs = drawDurationMs + Math.max(0, rows.length - 1) * staggerMs;
    const totalMs = drawEndMs + chevronFadeMs;
    const startTime = performance.now();

    if (mapInstance.getLayer(OVERLAY_LAYER_IDS.detoursChevrons)) {
      mapInstance.setPaintProperty(OVERLAY_LAYER_IDS.detoursChevrons, "icon-opacity", 0);
    }

    const step = (now: number): void => {
      if (!mapInstance || !mapReady) {
        animFrameId = null;
        return;
      }

      const elapsed = now - startTime;
      const progresses = rows.map((_, idx) => {
        const local = elapsed - idx * staggerMs;
        if (local <= 0) return 0;
        const linear = Math.min(1, local / drawDurationMs);
        // ease-out cubic
        return 1 - (1 - linear) ** 3;
      });

      const fc = buildDetoursGeoJson(rows, selectedDetourIndex, progresses);
      updateOverlayData(mapInstance, { detours: fc });

      if (elapsed >= drawEndMs && mapInstance.getLayer(OVERLAY_LAYER_IDS.detoursChevrons)) {
        const chevronRatio = Math.min(1, (elapsed - drawEndMs) / chevronFadeMs);
        mapInstance.setPaintProperty(OVERLAY_LAYER_IDS.detoursChevrons, "icon-opacity", [
          "*",
          chevronRatio,
          ["coalesce", ["get", "opacity"], 1],
        ]);
      }

      if (elapsed < totalMs) {
        animFrameId = requestAnimationFrame(step);
      } else {
        animFrameId = null;
        renderDetourLayersStatic(rows);
      }
    };

    animFrameId = requestAnimationFrame(step);
  }

  function notifyClosuresChanged(): void {
    syncClosureLayers();
    if (hasCalculated) {
      calcOutdated = true;
      autoRecompute.schedule();
    }
  }

  function showToast(message: string, undoable = false): void {
    toastMessage = message;
    toastUndoable = undoable;
  }

  function flyToSectionIds(sectionIds: readonly number[]): void {
    if (!mapInstance || !mapReady || !networkIndex) return;
    const allCoords: [number, number][] = [];
    for (const sid of sectionIds) {
      const coords = networkIndex.decodedSectionCoords.get(sid);
      if (coords) {
        allCoords.push(...coords);
      }
    }
    const bounds = computeBoundsForCoords(allCoords);
    if (!bounds) return;
    mapInstance.fitBounds(bounds, {
      padding: 80,
      maxZoom: 16,
      duration: prefersReducedMotion() ? 0 : 600,
    });
  }

  function handleSelectSearchHit(hit: StreetSearchHit): void {
    if (!network) return;
    editorState = addStreetClosure(editorState, network, hit.sectionIds, hit.name);
    searchQuery = "";
    searchOpen = false;
    searchActiveIndex = 0;
    notifyClosuresChanged();
    flyToSectionIds(hit.sectionIds);
  }

  function handleSearchKeydown(event: KeyboardEvent): void {
    if (searchHits.length === 0) {
      if (event.key === "Escape") {
        searchOpen = false;
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      searchOpen = true;
      searchActiveIndex = (searchActiveIndex + 1) % searchHits.length;
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      searchOpen = true;
      searchActiveIndex = (searchActiveIndex - 1 + searchHits.length) % searchHits.length;
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = searchHits[searchActiveIndex] ?? searchHits[0];
      if (target) {
        handleSelectSearchHit(target);
      }
    } else if (event.key === "Escape") {
      searchOpen = false;
    }
  }

  function handleRemoveClosure(closureId: string): void {
    editorState = removeClosure(editorState, closureId);
    notifyClosuresChanged();
    showToast(t("closure.removed"), true);
  }

  function handleUndo(): void {
    if (!canUndo(editorState)) return;
    editorState = undoEditor(editorState);
    notifyClosuresChanged();
  }

  function handleRedo(): void {
    if (!canRedo(editorState)) return;
    editorState = redoEditor(editorState);
    notifyClosuresChanged();
  }

  function handleSelectClosureRow(closure: EditorClosure): void {
    editorState = selectClosure(editorState, closure.id);
    syncClosureLayers();
    flyToSectionIds(closure.sectionIds);
  }

  function handleSelectDetourRow(index: number): void {
    selectedDetourIndex = selectedDetourIndex === index ? null : index;
    cancelDetourAnimation();
    renderDetourLayersStatic(detourRows);

    if (selectedDetourIndex !== null) {
      const row = detourRows[selectedDetourIndex];
      if (row && mapInstance && mapReady) {
        const bounds = computeBoundsForCoords(row.coords);
        if (bounds) {
          mapInstance.fitBounds(bounds, {
            padding: 72,
            maxZoom: 15.5,
            duration: prefersReducedMotion() ? 0 : 600,
          });
        }
      }
    }
  }

  async function runCalculation(switchToDetoursTab: boolean): Promise<void> {
    if (!engineClient || !networkIndex) return;
    autoRecompute.cancel();
    isCalculating = true;
    calcError = null;

    try {
      const inputs = toClosureInputs(editorState.closures);
      const { result } = await engineClient.computeCarDetours(inputs);
      carResult = result;
      hasCalculated = true;
      calcOutdated = false;
      selectedDetourIndex = null;

      const rows = buildDetourDisplayRows(networkIndex, result, gateways, places);
      detourRows = rows;
      loadRows = buildLoadStreetRows(networkIndex, result);

      const totalAlerts = result.noRoute.length + rdClosures.length;
      liveAnnouncement = t("calc.done.live", {
        detours: rows.length,
        alerts: totalAlerts,
      });

      if (switchToDetoursTab) {
        activeStep = "detours";
      }

      animateDetoursDrawIn(rows);
    } catch {
      calcError = t("calc.failed");
    } finally {
      isCalculating = false;
    }
  }

  function handleZoomIn(): void {
    mapInstance?.zoomIn({ duration: prefersReducedMotion() ? 0 : 200 });
  }

  function handleZoomOut(): void {
    mapInstance?.zoomOut({ duration: prefersReducedMotion() ? 0 : 200 });
  }

  function handleRecenter(): void {
    mapInstance?.easeTo({
      center: CHATEAU_LANDON_CENTER,
      zoom: 14.5,
      duration: prefersReducedMotion() ? 0 : 400,
    });
  }

  function handleMapKeydown(event: KeyboardEvent): void {
    if (!mapInstance) return;
    const panStep = 80;
    const duration = prefersReducedMotion() ? 0 : 180;
    if (event.key === "ArrowUp") {
      event.preventDefault();
      mapInstance.panBy([0, -panStep], { duration });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      mapInstance.panBy([0, panStep], { duration });
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      mapInstance.panBy([-panStep, 0], { duration });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      mapInstance.panBy([panStep, 0], { duration });
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      handleZoomIn();
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      handleZoomOut();
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((lower === "z" && event.shiftKey) || lower === "y") {
        event.preventDefault();
        handleRedo();
      }
    }
  }

  function loadLevelLabel(level: LoadLevel): string {
    if (level === "fort") return t("detour.load.high");
    if (level === "moyen") return t("detour.load.medium");
    return t("detour.load.low");
  }

  function formatClosureExceptions(closure: EditorClosure): string {
    const parts: string[] = [];
    if (closure.exceptions.riverains) {
      parts.push(t("closure.exceptions.riverains").toLocaleLowerCase("fr-FR"));
    }
    if (closure.exceptions.secours) {
      parts.push(t("closure.exceptions.secours").toLocaleLowerCase("fr-FR"));
    }
    if (closure.exceptions.bus) {
      parts.push(t("closure.exceptions.bus").toLocaleLowerCase("fr-FR"));
    }
    if (closure.exceptions.livraisons) {
      parts.push(t("closure.exceptions.livraisons").toLocaleLowerCase("fr-FR"));
    }
    return parts.join(", ");
  }

  function resolveTargetName(id: string): string {
    const gw = gateways.find((g) => g.id === id);
    if (gw) return gw.name;
    const pl = places.find((p) => p.id === id);
    if (pl) return pl.name;
    return id;
  }

  function populateInitialMapData(): void {
    if (!mapInstance || !mapReady || !network || !networkIndex) return;
    updateOverlayData(mapInstance, {
      sections: buildSectionsGeoJson(network, networkIndex),
      gateways: buildGatewaysGeoJson(networkIndex, gateways),
      places: buildPlacesGeoJson(places),
    });
    syncClosureLayers();
  }

  onMount(() => {
    let destroyed = false;

    const maplibregl = initMapLibre();
    const origin = window.location.origin;

    if (mapContainer) {
      const map = new maplibregl.Map({
        container: mapContainer,
        style: createBasemapStyle(origin),
        center: CHATEAU_LANDON_CENTER,
        zoom: 14.5,
        attributionControl: false,
      });

      mapInstance = map;

      map.on("load", () => {
        if (destroyed) return;
        registerMapPatterns(map);
        ensureOverlayLayers(map);
        mapReady = true;
        populateInitialMapData();

        map.on("mousemove", OVERLAY_LAYER_IDS.sectionsHit, (ev: MapLayerMouseEvent) => {
          if (activeStep !== "closures") {
            if (hoveredSectionId !== null) {
              hoveredSectionId = null;
              hoverTooltip = null;
              syncHoverLayer(null);
            }
            map.getCanvas().style.cursor = "";
            return;
          }

          const feat = ev.features?.[0];
          const sectionIdRaw = feat?.properties?.["sectionId"];
          const sectionId = typeof sectionIdRaw === "number" ? sectionIdRaw : Number(sectionIdRaw);
          if (!Number.isFinite(sectionId)) return;

          map.getCanvas().style.cursor = "pointer";
          if (hoveredSectionId !== sectionId) {
            hoveredSectionId = sectionId;
            syncHoverLayer(sectionId);
          }

          const nameProp = feat?.properties?.["name"];
          const lenProp = feat?.properties?.["lengthM"];
          hoverTooltip = {
            x: ev.point.x,
            y: ev.point.y,
            name:
              typeof nameProp === "string" && nameProp.length > 0 ? nameProp : t("step.closures"),
            lengthM: typeof lenProp === "number" ? lenProp : Number(lenProp ?? 0),
          };
        });

        map.on("mouseleave", OVERLAY_LAYER_IDS.sectionsHit, () => {
          map.getCanvas().style.cursor = "";
          hoveredSectionId = null;
          hoverTooltip = null;
          syncHoverLayer(null);
        });

        map.on("click", OVERLAY_LAYER_IDS.sectionsHit, (ev: MapLayerMouseEvent) => {
          if (activeStep !== "closures" || !network) return;
          const feat = ev.features?.[0];
          const sectionIdRaw = feat?.properties?.["sectionId"];
          const sectionId = typeof sectionIdRaw === "number" ? sectionIdRaw : Number(sectionIdRaw);
          if (!Number.isFinite(sectionId)) return;

          if (ev.originalEvent.shiftKey) {
            editorState = extendClosureToSection(
              editorState,
              network,
              sectionId,
              t("step.closures"),
            );
          } else {
            editorState = clickSectionClosure(editorState, network, sectionId, t("step.closures"));
          }
          notifyClosuresChanged();
        });
      });
    }

    const client = createEngineWorkerClient();
    engineClient = client;

    void (async () => {
      try {
        const [netRes, gwRes, plRes] = await Promise.all([
          fetch("/data/chateau-landon.network.json"),
          fetch("/data/chateau-landon.gateways.json"),
          fetch("/data/chateau-landon.places.json"),
        ]);
        if (destroyed) return;

        const netData = (await netRes.json()) as NetworkBuild;
        const gwData = (await gwRes.json()) as Gateway[];
        const plData = (await plRes.json()) as Place[];
        if (destroyed) return;

        network = netData;
        networkIndex = buildNetworkIndex(netData);
        gateways = gwData;
        places = plData;

        if (isDemo) {
          editorState = createEditorState(createDemoClosures(netData));
        } else {
          editorState = createEditorState([]);
        }

        await client.loadNetwork(netData, gwData, plData);
        if (destroyed) return;

        populateInitialMapData();
      } catch {
        if (!destroyed) {
          calcError = t("calc.failed");
        }
      }
    })();

    return () => {
      destroyed = true;
    };
  });

  onDestroy(() => {
    autoRecompute.cancel();
    cancelDetourAnimation();
    engineClient?.terminate();
    engineClient = null;
    mapInstance?.remove();
    mapInstance = null;
  });
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<svelte:head>
  <title>{eventTitle} — {t("app.name")}</title>
</svelte:head>

<div class="editor-shell">
  <TopBar activeNav="events" />

  <div class="editor-workspace">
    <!-- Left docked 400 px panel (design.md §5.1) -->
    <aside class="editor-panel" aria-label={eventTitle}>
      <div class="panel-header">
        <a class="panel-back t-small" href={resolve("/")}>
          ← {t("event.back")}
        </a>
        <h1 class="panel-title t-h2">{eventTitle}</h1>
        <p class="panel-schedule t-small">{eventShortSchedule}</p>
        <div class="panel-status">
          <StatusBadge status="brouillon" />
        </div>
      </div>

      <!-- Numbered workflow tabs (1–4) -->
      <div class="panel-steps" role="tablist" aria-label={t("events.title")}>
        <button
          type="button"
          role="tab"
          aria-selected={activeStep === "closures"}
          class="step-tab {activeStep === 'closures' ? 'step-tab--active' : ''}"
          onclick={() => {
            activeStep = "closures";
          }}
        >
          1 {t("step.closures")}{#if editorState.closures.length > 0}
            · {editorState.closures.length}{/if}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeStep === "detours"}
          disabled={!hasCalculated}
          class="step-tab {activeStep === 'detours' ? 'step-tab--active' : ''}"
          onclick={() => {
            activeStep = "detours";
          }}
        >
          2 {t("step.detours")}{#if hasCalculated}
            · {detourRows.length}{/if}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeStep === "alerts"}
          disabled={!hasCalculated}
          class="step-tab {activeStep === 'alerts' ? 'step-tab--active' : ''}"
          onclick={() => {
            activeStep = "alerts";
          }}
        >
          3 {t("step.alerts")}{#if hasCalculated}
            · {alertCount}{/if}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeStep === "signs"}
          disabled={!hasCalculated}
          class="step-tab {activeStep === 'signs' ? 'step-tab--active' : ''}"
          onclick={() => {
            activeStep = "signs";
          }}
        >
          4 {t("step.signs")}
        </button>
      </div>

      <!-- Step body -->
      <div class="panel-body">
        {#if calcError}
          <div class="panel-banner panel-banner--error" role="alert">
            {calcError}
          </div>
        {/if}

        {#if calcOutdated && hasCalculated}
          <p class="panel-banner t-small">{t("calc.outdated")}</p>
        {/if}

        {#if activeStep === "closures"}
          <div class="search-box">
            <label class="sr-only" for="street-search-input">
              {t("closure.search.placeholder")}
            </label>
            <input
              id="street-search-input"
              type="search"
              class="search-input"
              placeholder={t("closure.search.placeholder")}
              bind:value={searchQuery}
              role="combobox"
              aria-expanded={searchOpen && searchHits.length > 0}
              aria-controls="street-search-listbox"
              aria-autocomplete="list"
              onfocus={() => {
                searchOpen = true;
              }}
              oninput={() => {
                searchOpen = true;
                searchActiveIndex = 0;
              }}
              onkeydown={handleSearchKeydown}
            />

            {#if searchOpen && searchHits.length > 0}
              <ul id="street-search-listbox" class="search-results" role="listbox">
                {#each searchHits as hit, idx (hit.name)}
                  <li role="option" aria-selected={idx === searchActiveIndex}>
                    <button
                      type="button"
                      class="search-hit {idx === searchActiveIndex ? 'search-hit--active' : ''}"
                      onclick={() => handleSelectSearchHit(hit)}
                    >
                      <span class="t-street">{hit.name}</span>
                      <span class="t-small search-hit__meta">
                        {#if hit.refRoute}{hit.refRoute} ·
                        {/if}{formatDistanceFr(hit.totalLengthM)}
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>

          <div class="history-toolbar">
            <Button
              variant="quiet"
              disabled={!canUndo(editorState)}
              onclick={handleUndo}
              title="{t('closure.undo')} (Ctrl+Z)"
            >
              ↶ {t("closure.undo")}
            </Button>
            <Button
              variant="quiet"
              disabled={!canRedo(editorState)}
              onclick={handleRedo}
              ariaLabel="Rétablir (Ctrl+Y)"
              title="Rétablir (Ctrl+Y)"
            >
              ↷
            </Button>
          </div>

          <p class="panel-hint t-small">{t("closure.hint.extend")}</p>

          {#if editorState.closures.length === 0}
            <EmptyState message={t("closure.empty")} />
          {:else}
            <div class="closure-list" data-testid="closure-list">
              {#each editorState.closures as closure (closure.id)}
                <StreetRow
                  streetName={closure.label}
                  windowText={EVENT_WINDOW_TEXT}
                  exceptionsText={formatClosureExceptions(closure)}
                  selected={editorState.selectedClosureId === closure.id}
                  onclick={() => handleSelectClosureRow(closure)}
                >
                  {#snippet actions()}
                    <Button variant="quiet" onclick={() => handleRemoveClosure(closure.id)}>
                      {t("closure.remove")}
                    </Button>
                  {/snippet}
                </StreetRow>
                {#if closure.isDepartmentalRoad}
                  <p class="rd-reminder t-small">{t("closure.rd")}</p>
                {/if}
              {/each}
            </div>
          {/if}
        {:else if activeStep === "detours"}
          <div class="detours-controls">
            <SegmentedControl
              options={profileOptions}
              bind:value={selectedProfile}
              ariaLabel={t("step.detours")}
            />
          </div>

          {#if detourRows.length === 0}
            <EmptyState message={t("detour.none")} />
          {:else}
            <div class="detour-list" data-testid="detour-list">
              {#each detourRows as row (row.index)}
                {@const isSelected = selectedDetourIndex === row.index}
                <button
                  type="button"
                  class="detour-row {isSelected ? 'detour-row--selected' : ''}"
                  aria-pressed={isSelected}
                  onclick={() => handleSelectDetourRow(row.index)}
                >
                  <span class="detour-row__route t-street">
                    {t("detour.row", { from: row.fromName, to: row.toName })}
                  </span>
                  <span class="detour-row__metrics t-small t-figure">
                    + {formatDistanceFr(row.deltaM)} · {formatAddedTimeFr(row.deltaS)}
                  </span>
                  {#if row.viaStreets.length > 0}
                    <span class="detour-row__via t-small">
                      {t("detour.via", { streets: row.viaStreets.join(", ") })}
                    </span>
                  {/if}
                </button>
              {/each}
            </div>

            {#if loadRows.length > 0}
              <section class="load-section" aria-labelledby="load-heading">
                <h2 id="load-heading" class="t-h3">{t("detour.load.title")}</h2>
                <ul class="load-list">
                  {#each loadRows.slice(0, 10) as item (item.name)}
                    <li class="load-item">
                      <span class="load-item__name t-street">{item.name}</span>
                      <span class="load-item__bar-track" aria-hidden="true">
                        <span
                          class="load-item__bar-fill load-item__bar-fill--{item.level}"
                          style="width: {Math.max(12, Math.round(item.value * 100))}%"
                        ></span>
                      </span>
                      <span class="load-item__level t-small">{loadLevelLabel(item.level)}</span>
                    </li>
                  {/each}
                </ul>
                <p class="load-help t-small">{t("detour.load.help")}</p>
              </section>
            {/if}
          {/if}
        {:else if activeStep === "alerts"}
          {#if alertCount === 0}
            <p class="alerts-ok t-body">{t("alert.none")}</p>
          {:else}
            <div class="alerts-list">
              {#each noRoutePairs as pair (`${pair.from}-${pair.to}`)}
                <WarningRow
                  severity="blocking"
                  title={t("alert.noRoute", {
                    from: resolveTargetName(pair.from),
                    to: resolveTargetName(pair.to),
                  })}
                  description={t("alert.cannotSend")}
                />
              {/each}
              {#each rdClosures as closure (closure.id)}
                <WarningRow
                  severity="check"
                  title={`${closure.label} — ${t("closure.rd")}`}
                  onShowOnMap={() => flyToSectionIds(closure.sectionIds)}
                />
              {/each}
            </div>
          {/if}
        {:else}
          <EmptyState message={t("sign.move.hint")} />
        {/if}
      </div>

      <!-- Pinned footer with THE single yellow primary button (design.md §5.1 & §6) -->
      <div class="panel-footer">
        <Button
          variant="primary"
          fullWidth
          disabled={isCalculating || !network || editorState.closures.length === 0}
          onclick={() => void runCalculation(true)}
        >
          {isCalculating ? t("calc.running") : t("calc.run")}
        </Button>

        {#if dataDateText}
          <p class="panel-data-date t-small">{dataDateText}</p>
        {/if}
      </div>
    </aside>

    <!-- Full-bleed MapLibre map -->
    <main class="editor-map-stage">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        bind:this={mapContainer}
        class="map-canvas"
        tabindex="0"
        role={activeStep === "closures" ? "application" : "region"}
        aria-label="{t('app.name')} — {t('app.commune')}"
        onkeydown={handleMapKeydown}
      ></div>

      <!-- Cursor tooltip on street hover (design.md §4.2) -->
      {#if hoverTooltip}
        <div
          class="map-tooltip"
          style="left: {hoverTooltip.x + 14}px; top: {hoverTooltip.y - 12}px;"
          aria-hidden="true"
        >
          <span class="t-street">{hoverTooltip.name}</span>
          <span class="t-small t-figure">{formatDistanceFr(hoverTooltip.lengthM)}</span>
        </div>
      {/if}

      <!-- Floating top-right zoom / recenter controls -->
      <div class="map-controls">
        <button
          type="button"
          class="map-ctrl-btn"
          aria-label="Zoom avant (+)"
          onclick={handleZoomIn}
        >
          +
        </button>
        <button
          type="button"
          class="map-ctrl-btn"
          aria-label="Zoom arrière (−)"
          onclick={handleZoomOut}
        >
          −
        </button>
        <button
          type="button"
          class="map-ctrl-btn"
          aria-label={t("app.commune")}
          onclick={handleRecenter}
        >
          ⌖
        </button>
      </div>

      <!-- Floating bottom-right collapsible Legend + OSM attribution -->
      <div class="map-bottom-right">
        <div class="map-legend">
          <button
            type="button"
            class="map-legend__toggle t-micro"
            aria-expanded={legendOpen}
            onclick={() => {
              legendOpen = !legendOpen;
            }}
          >
            <span>{t("export.legend")}</span>
            <span aria-hidden="true">{legendOpen ? "▾" : "▸"}</span>
          </button>

          {#if legendOpen}
            <ul class="map-legend__items">
              <li class="map-legend__item t-micro">
                <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
                  <rect width="28" height="10" rx="2" fill="#D3122B" />
                  <path
                    d="M-2 10L6 0M6 10L14 0M14 10L22 0M22 10L30 0"
                    stroke="#FFFFFF"
                    stroke-width="3"
                  />
                </svg>
                <span>{t("export.legend.closure")}</span>
              </li>
              <li class="map-legend__item t-micro">
                <svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true">
                  <rect width="28" height="10" rx="3" fill="#1E2A36" />
                  <rect x="1.5" y="1.5" width="25" height="7" rx="2" fill="#FFC400" />
                  <polyline
                    points="12,3 16,5 12,7"
                    fill="none"
                    stroke="#1E2A36"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>{t("export.legend.detour")}</span>
              </li>
            </ul>
          {/if}
        </div>

        <div class="map-attribution t-micro">{t("map.attribution")}</div>
      </div>
    </main>
  </div>

  <!-- Polite live region announcing calculation results (REQ-NFR-02, design.md §8) -->
  <div
    class="sr-only"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    data-testid="calc-live-region"
  >
    {liveAnnouncement}
  </div>

  <Toast
    message={toastMessage}
    actionLabel={toastUndoable ? t("closure.undo") : undefined}
    onAction={toastUndoable
      ? () => {
          handleUndo();
          toastMessage = null;
          toastUndoable = false;
        }
      : undefined}
    onDismiss={() => {
      toastMessage = null;
      toastUndoable = false;
    }}
  />
</div>

<style>
  .editor-shell {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    background-color: var(--c-stone);
    color: var(--c-slate);
    overflow: hidden;
  }

  .editor-workspace {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
  }

  /* Left docked panel: 400 px on >= 1280 px, 360 px on 960..1279 px (design.md §5.1 & §9) */
  .editor-panel {
    width: var(--panel-w);
    flex: 0 0 var(--panel-w);
    display: flex;
    flex-direction: column;
    min-height: 0;
    background-color: var(--c-paper);
    border-right: 1px solid var(--c-line);
  }

  @media (max-width: 1279px) {
    .editor-panel {
      width: var(--panel-w-md);
      flex-basis: var(--panel-w-md);
    }
  }

  .panel-header {
    padding: var(--s-4) var(--s-4) var(--s-3);
    border-bottom: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .panel-back {
    color: var(--c-river);
    text-decoration: none;
    align-self: flex-start;
  }

  .panel-back:hover {
    text-decoration: underline;
  }

  .panel-title {
    color: var(--c-slate);
  }

  .panel-schedule {
    color: var(--c-slate-2);
  }

  .panel-status {
    padding-top: var(--s-1);
  }

  .panel-steps {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--c-line);
    background-color: var(--c-paper);
    overflow-x: auto;
  }

  .step-tab {
    flex: 1 0 auto;
    min-height: var(--touch-target);
    padding: 0 var(--s-2);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--c-slate-2);
    font: var(--t-small);
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .step-tab--active {
    color: var(--c-slate);
    font-weight: 700;
    border-bottom-color: var(--c-slate);
  }

  .step-tab:disabled {
    color: var(--c-slate-3);
    cursor: not-allowed;
  }

  .panel-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: var(--s-4);
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .panel-banner {
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-stone);
    color: var(--c-slate);
    border-left: 3px solid var(--c-river);
  }

  .panel-banner--error {
    border-left-color: var(--c-red);
    color: var(--c-red);
    background-color: var(--c-paper);
    border-top: 1px solid var(--c-line);
    border-right: 1px solid var(--c-line);
    border-bottom: 1px solid var(--c-line);
  }

  .search-box {
    position: relative;
  }

  .search-input {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-body);
  }

  .search-results {
    position: absolute;
    z-index: 20;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    box-shadow: var(--shadow-float);
    max-height: 260px;
    overflow-y: auto;
  }

  .search-hit {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-2) var(--s-3);
    border: 0;
    border-bottom: 1px solid var(--c-line);
    background: transparent;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    text-align: left;
    cursor: pointer;
  }

  .search-hit--active,
  .search-hit:hover {
    background-color: var(--c-stone);
  }

  .search-hit__meta {
    color: var(--c-slate-2);
  }

  .history-toolbar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--s-1);
  }

  .panel-hint {
    color: var(--c-slate-2);
  }

  .closure-list {
    border-top: 1px solid var(--c-line);
  }

  .rd-reminder {
    padding: var(--s-2) var(--s-3);
    color: var(--c-slate-2);
    background-color: var(--c-stone);
    border-bottom: 1px solid var(--c-line);
    border-left: 3px solid var(--c-yellow);
  }

  .detours-controls {
    padding-bottom: var(--s-2);
  }

  .detour-list {
    border-top: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
  }

  .detour-row {
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--s-3) var(--s-2);
    border: 0;
    border-bottom: 1px solid var(--c-line);
    background-color: var(--c-paper);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    text-align: left;
    cursor: pointer;
  }

  .detour-row--selected {
    background-color: var(--c-stone);
    box-shadow: inset 3px 0 0 var(--c-river);
  }

  .detour-row__route {
    color: var(--c-slate);
  }

  .detour-row__metrics {
    color: var(--c-slate);
  }

  .detour-row__via {
    color: var(--c-slate-2);
  }

  .load-section {
    padding-top: var(--s-4);
    border-top: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .load-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .load-item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 48px;
    align-items: center;
    gap: var(--s-2);
  }

  .load-item__name {
    color: var(--c-slate);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .load-item__bar-track {
    display: block;
    height: 8px;
    background-color: var(--c-stone);
    overflow: hidden;
  }

  .load-item__bar-fill {
    display: block;
    height: 100%;
    background-color: var(--c-slate);
  }

  .load-item__bar-fill--moyen {
    background-color: var(--c-slate-2);
  }

  .load-item__bar-fill--faible {
    background-color: var(--c-slate-3);
  }

  .load-item__level {
    color: var(--c-slate-2);
    text-align: right;
  }

  .load-help {
    color: var(--c-slate-2);
  }

  .alerts-ok {
    color: var(--c-green);
    font-weight: 500;
  }

  .alerts-list {
    border-top: 1px solid var(--c-line);
  }

  .panel-footer {
    padding: var(--s-4);
    border-top: 1px solid var(--c-line);
    background-color: var(--c-paper);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .panel-data-date {
    color: var(--c-slate-2);
  }

  /* Map stage */
  .editor-map-stage {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }

  .map-canvas {
    width: 100%;
    height: 100%;
  }

  .map-tooltip {
    position: absolute;
    z-index: 15;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    box-shadow: var(--shadow-float);
    white-space: nowrap;
  }

  .map-controls {
    position: absolute;
    top: var(--s-4);
    right: var(--s-4);
    z-index: 10;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .map-ctrl-btn {
    width: var(--touch-target);
    height: var(--touch-target);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    background-color: var(--c-paper);
    color: var(--c-slate);
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 600;
    box-shadow: var(--shadow-float);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .map-ctrl-btn:hover {
    background-color: var(--c-stone);
  }

  .map-bottom-right {
    position: absolute;
    right: var(--s-4);
    bottom: var(--s-4);
    z-index: 10;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--s-2);
  }

  .map-legend {
    background-color: var(--c-paper);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    box-shadow: var(--shadow-float);
    padding: var(--s-2) var(--s-3);
    min-width: 156px;
  }

  .map-legend__toggle {
    width: 100%;
    min-height: 32px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--c-slate);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s-2);
    cursor: pointer;
  }

  .map-legend__items {
    list-style: none;
    margin: var(--s-2) 0 0;
    padding: var(--s-2) 0 0;
    border-top: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .map-legend__item {
    display: flex;
    align-items: center;
    gap: var(--s-2);
    color: var(--c-slate);
  }

  .map-attribution {
    padding: 2px var(--s-2);
    background-color: rgba(248, 249, 247, 0.92);
    color: var(--c-slate-2);
  }
</style>
