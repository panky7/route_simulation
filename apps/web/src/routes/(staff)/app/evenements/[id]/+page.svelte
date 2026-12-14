<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { onDestroy, onMount } from "svelte";
  import type { Map as MapLibreMap, MapLayerMouseEvent } from "maplibre-gl";
  import "maplibre-gl/dist/maplibre-gl.css";
  import type {
    Alert,
    AnalysisResult,
    ClosureDirection,
    ForcedViaInput,
    Gateway,
    LoadLevel,
    NetworkBuild,
    Place,
    ProfileResult,
    Sign,
    SignEdit,
    VehicleProfile,
  } from "@deviation/engine";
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
    buildHgvWarningsGeoJson,
    buildHoverGeoJson,
    buildLoadStreetRows,
    buildNetworkIndex,
    buildPlacesGeoJson,
    buildSectionsGeoJson,
    buildSignsGeoJson,
    buildUnreachableGeoJson,
    computeBoundsForCoords,
    extractCoordsFromAlert,
    formatAlertMessage,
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
    updateClosureDetails,
    type EditorClosure,
    type EditorState,
    type EditorStep,
    type StreetSearchHit,
  } from "$lib/editor/state.js";
  import {
    formatAddedTimeFr,
    formatDateFr,
    formatDateRangeFr,
    formatDistanceFr,
    formatShortDateFr,
    formatTimeFr,
    t,
    type EventStatus,
  } from "$lib/i18n/index.js";
  import { initMapLibre } from "$lib/map/browser.js";
  import { OVERLAY_LAYER_IDS, ensureOverlayLayers, updateOverlayData } from "$lib/map/layers.js";
  import { registerMapPatterns } from "$lib/map/patterns.js";
  import { CHATEAU_LANDON_CENTER, createBasemapStyle } from "$lib/map/style.js";
  import { createEngineWorkerClient, type EngineClient } from "$lib/worker/client.js";

  interface Props {
    data: {
      user: { id: string; name: string; email: string; role: string } | null;
      csrfToken: string | null;
    };
  }

  interface OverlapItem {
    eventId: string;
    name: string;
    startsAt: string;
    endsAt: string;
  }

  const { data }: Props = $props();

  const DEFAULT_START = "2027-06-12T04:00:00Z";
  const DEFAULT_END = "2027-06-12T17:00:00Z";

  const eventId = $derived(page.params.id ?? "demo");
  const isDemo = $derived(eventId === "demo");

  let eventTitle = $state("Brocante de printemps");
  let eventSlug = $state("");
  let eventStart = $state(DEFAULT_START);
  let eventEnd = $state(DEFAULT_END);
  let eventStatus = $state<EventStatus>("brouillon");
  let eventVersion = $state(1);
  let eventNotes = $state("");
  let savedIndicator = $state(false);
  let overlaps = $state<OverlapItem[]>([]);

  const eventWindowText = $derived(`${formatTimeFr(eventStart)} – ${formatTimeFr(eventEnd)}`);
  const eventShortSchedule = $derived(`${formatShortDateFr(eventStart)}, ${eventWindowText}`);

  let mapContainer: HTMLDivElement | undefined = $state();
  let mapInstance: MapLibreMap | null = null;
  let mapReady = $state(false);
  let engineClient: EngineClient | null = null;

  let network = $state.raw<NetworkBuild | null>(null);
  let networkIndex = $state.raw<NetworkIndex | null>(null);
  let gateways = $state.raw<Gateway[]>([]);
  let places = $state.raw<Place[]>([]);

  let editorState = $state<EditorState>(createEditorState());
  let expandedClosureId = $state<string | null>(null);
  let activeStep = $state<EditorStep>("closures");
  let selectedProfile = $state<VehicleProfile>("car");
  let forcingVia = $state(false);
  let forcedVias = $state<ForcedViaInput[]>([]);

  let searchQuery = $state("");
  let searchActiveIndex = $state(0);
  let searchOpen = $state(false);

  let isCalculating = $state(false);
  let hasCalculated = $state(false);
  let calcOutdated = $state(false);
  let calcError = $state<string | null>(null);
  let analysis = $state.raw<AnalysisResult | null>(null);
  let selectedDetourIndex = $state<number | null>(null);

  let alertAckMap = $state<Record<string, { checked: boolean; comment: string }>>({});
  let signEdits = $state<SignEdit[]>([]);
  let manualSigns = $state<Sign[]>([]);
  let showPublishConfirm = $state(false);

  let hoveredSectionId = $state<number | null>(null);
  let hoverTooltip = $state<{ x: number; y: number; name: string; lengthM: number } | null>(null);
  let legendOpen = $state(true);

  let liveAnnouncement = $state("");
  let toastMessage = $state<string | null>(null);
  let toastUndoable = $state(false);

  let animFrameId: number | null = null;

  const profileOptions: readonly SegmentOption[] = [
    { value: "car", label: t("profile.car") },
    { value: "hgv", label: t("profile.hgv") },
    { value: "emergency", label: t("profile.emergency") },
  ];

  const searchHits = $derived<StreetSearchHit[]>(
    network ? searchCommuneStreets(network, searchQuery, 8) : [],
  );

  const activeProfileResult = $derived<ProfileResult | null>(
    analysis ? analysis.profiles[selectedProfile] : null,
  );

  const detourRows = $derived<DetourDisplayRow[]>(
    networkIndex && activeProfileResult
      ? buildDetourDisplayRows(networkIndex, activeProfileResult, gateways, places)
      : [],
  );

  const loadRows = $derived<LoadStreetRow[]>(
    networkIndex && activeProfileResult
      ? buildLoadStreetRows(networkIndex, activeProfileResult)
      : [],
  );

  const allAlerts = $derived<Alert[]>(analysis?.alerts ?? []);
  const blockingAlerts = $derived(allAlerts.filter((a) => a.severity === "bloquant"));
  const checkAlerts = $derived(allAlerts.filter((a) => a.severity === "a_verifier"));
  const alertCount = $derived(allAlerts.length);
  const signsList = $derived<Sign[]>(
    manualSigns.length > 0 ? manualSigns : (analysis?.signs ?? []),
  );

  const showSendAsPrimary = $derived(
    hasCalculated &&
      !calcOutdated &&
      !isCalculating &&
      blockingAlerts.length === 0 &&
      (activeStep === "alerts" || activeStep === "signs") &&
      eventStatus === "brouillon",
  );

  const dataDateText = $derived(
    network ? t("data.date", { date: formatDateFr(network.osmTimestamp) }) : "",
  );

  const autoRecompute = createDebouncer(600, () => {
    void runCalculation(false);
  });

  const autoSave = createDebouncer(1200, () => {
    void persistEventDraft();
  });

  function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (data.csrfToken) {
      headers["x-csrf-token"] = data.csrfToken;
    }
    return headers;
  }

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

  function syncAnalysisOverlays(): void {
    if (!mapInstance || !mapReady) return;
    if (!analysis) {
      updateOverlayData(mapInstance, {
        hgvWarnings: { type: "FeatureCollection", features: [] },
        unreachable: { type: "FeatureCollection", features: [] },
        signs: { type: "FeatureCollection", features: [] },
      });
      return;
    }
    updateOverlayData(mapInstance, {
      hgvWarnings: buildHgvWarningsGeoJson(analysis.alerts),
      unreachable: buildUnreachableGeoJson(analysis),
      signs: buildSignsGeoJson(signsList),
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
    if (!isDemo && data.user) {
      savedIndicator = false;
      autoSave.schedule();
    }
  }

  function showToast(message: string, undoable = false): void {
    toastMessage = message;
    toastUndoable = undoable;
  }

  function flyToCoords(coords: readonly [number, number][]): void {
    if (!mapInstance || !mapReady) return;
    const bounds = computeBoundsForCoords(coords);
    if (!bounds) return;
    mapInstance.fitBounds(bounds, {
      padding: 80,
      maxZoom: 16,
      duration: prefersReducedMotion() ? 0 : 600,
    });
  }

  function flyToSectionIds(sectionIds: readonly number[]): void {
    if (!networkIndex) return;
    const allCoords: [number, number][] = [];
    for (const sid of sectionIds) {
      const coords = networkIndex.decodedSectionCoords.get(sid);
      if (coords) allCoords.push(...coords);
    }
    flyToCoords(allCoords);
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
      if (event.key === "Escape") searchOpen = false;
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
      if (target) handleSelectSearchHit(target);
    } else if (event.key === "Escape") {
      searchOpen = false;
    }
  }

  function handleRemoveClosure(closureId: string): void {
    editorState = removeClosure(editorState, closureId);
    if (expandedClosureId === closureId) expandedClosureId = null;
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
    expandedClosureId = expandedClosureId === closure.id ? null : closure.id;
    syncClosureLayers();
    flyToSectionIds(closure.sectionIds);
  }

  function handleUpdateClosure(
    closureId: string,
    patch: Parameters<typeof updateClosureDetails>[2],
  ): void {
    editorState = updateClosureDetails(editorState, closureId, patch);
    notifyClosuresChanged();
  }

  function handleSelectDetourRow(index: number): void {
    selectedDetourIndex = selectedDetourIndex === index ? null : index;
    cancelDetourAnimation();
    renderDetourLayersStatic(detourRows);

    if (selectedDetourIndex !== null) {
      const row = detourRows[selectedDetourIndex];
      if (row) flyToCoords(row.coords);
    }
  }

  function handleProfileChange(next: string): void {
    if (next === "car" || next === "hgv" || next === "emergency") {
      selectedProfile = next;
      selectedDetourIndex = null;
      cancelDetourAnimation();
      renderDetourLayersStatic(detourRows);
    }
  }

  async function persistEventDraft(): Promise<void> {
    if (isDemo || !data.user || !network || !networkIndex) return;
    try {
      const closurePayloads = editorState.closures.map((c) => {
        const refs = c.sectionIds
          .map((sid) => networkIndex!.sectionById.get(sid)?.ref)
          .filter((r): r is NonNullable<typeof r> => r !== undefined);
        const coords: [number, number][] = [];
        for (const sid of c.sectionIds) {
          const pts = networkIndex!.decodedSectionCoords.get(sid);
          if (pts) coords.push(...pts);
        }
        return {
          id: c.id,
          sectionRefs: refs,
          startOffset: c.startOffset ?? 0,
          endOffset: c.endOffset ?? 1,
          direction: c.direction,
          startsAt: c.startsAt,
          endsAt: c.endsAt,
          excRiverains: c.exceptions.riverains,
          excSecours: c.exceptions.secours,
          excBus: c.exceptions.bus,
          excLivraisons: c.exceptions.livraisons,
          geometry: {
            type: "LineString" as const,
            coordinates:
              coords.length >= 2
                ? coords
                : ([
                    [2.7014, 48.1496],
                    [2.702, 48.15],
                  ] as [number, number][]),
          },
          label: c.label,
        };
      });

      const alertAcksPayload = Object.entries(alertAckMap)
        .filter(([, entry]) => entry.checked)
        .map(([alertKey, entry]) => ({ alertKey, comment: entry.comment || null }));

      const response = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({
          version: eventVersion,
          notes: eventNotes || null,
          closures: closurePayloads,
          alertAcks: alertAcksPayload,
          signEdits: signEdits.map((se) => ({
            signKey: se.signKey,
            action: se.action,
            payload: se.payload ?? {},
          })),
        }),
      });

      if (response.ok) {
        const updated = (await response.json()) as {
          event?: { version: number; status: EventStatus };
          overlaps?: OverlapItem[];
        };
        if (updated.event) {
          eventVersion = updated.event.version;
          eventStatus = updated.event.status;
        }
        if (updated.overlaps) overlaps = updated.overlaps;
        savedIndicator = true;
      }
    } catch {
      // Offline safe
    }
  }

  async function runCalculation(switchToDetoursTab: boolean): Promise<void> {
    if (!engineClient || !networkIndex) return;
    autoRecompute.cancel();
    isCalculating = true;
    calcError = null;

    try {
      const inputs = toClosureInputs($state.snapshot(editorState.closures));
      const { analysis: nextAnalysis } = await engineClient.analyzeFullEvent({
        closures: inputs,
        forcedVias: $state.snapshot(forcedVias),
        signEdits: $state.snapshot(signEdits),
      });

      analysis = nextAnalysis;
      manualSigns = nextAnalysis.signs;
      hasCalculated = true;
      calcOutdated = false;
      selectedDetourIndex = null;

      const currentRows = buildDetourDisplayRows(
        networkIndex,
        nextAnalysis.profiles[selectedProfile],
        gateways,
        places,
      );

      liveAnnouncement = t("calc.done.live", {
        detours: currentRows.length,
        alerts: nextAnalysis.alerts.length,
      });

      if (switchToDetoursTab) {
        activeStep = "detours";
      }

      syncAnalysisOverlays();
      animateDetoursDrawIn(currentRows);

      if (!isDemo && data.user) {
        void fetch(`/api/events/${encodeURIComponent(eventId)}/analysis`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            eventVersion,
            buildId: nextAnalysis.buildId,
            inputHash: nextAnalysis.inputHash,
            result: nextAnalysis,
          }),
        });
      }
    } catch {
      calcError = t("calc.failed");
    } finally {
      isCalculating = false;
    }
  }

  function handleAddManualSign(): void {
    const nextNum = signsList.reduce((acc, s) => Math.max(acc, s.number), 0) + 1;
    const center = mapInstance
      ? mapInstance.getCenter()
      : { lng: CHATEAU_LANDON_CENTER[0], lat: CHATEAU_LANDON_CENTER[1] };
    const key = `manual-${Date.now()}`;
    const newSign: Sign = {
      key,
      number: nextNum,
      type: "deviation",
      lon: center.lng,
      lat: center.lat,
      facingDeg: 0,
      street: t("app.commune"),
      label: t("sign.type.deviation"),
    };
    signEdits = [
      ...signEdits,
      {
        signKey: key,
        action: "add",
        payload: {
          type: newSign.type,
          lon: newSign.lon,
          lat: newSign.lat,
          facingDeg: newSign.facingDeg,
          street: newSign.street,
          label: newSign.label,
        },
      },
    ];
    manualSigns = [...signsList, newSign];
    syncAnalysisOverlays();
    showToast(t("sign.add"));
    if (!isDemo && data.user) autoSave.schedule();
  }

  function handleRelabelSign(signKey: string, label: string): void {
    manualSigns = signsList.map((s) => (s.key === signKey ? { ...s, label } : s));
    signEdits = [
      ...signEdits.filter((e) => !(e.signKey === signKey && e.action === "relabel")),
      { signKey, action: "relabel", payload: { label } },
    ];
    if (!isDemo && data.user) autoSave.schedule();
  }

  function handleDeleteSign(signKey: string): void {
    manualSigns = signsList.filter((s) => s.key !== signKey);
    signEdits = [...signEdits, { signKey, action: "delete", payload: {} }];
    syncAnalysisOverlays();
    if (!isDemo && data.user) autoSave.schedule();
  }

  async function handleTransition(target: "a_valider" | "publie" | "annule"): Promise<void> {
    if (target === "a_valider" && blockingAlerts.length > 0) {
      showToast(t("alert.cannotSend"));
      return;
    }
    if (!isDemo && data.user) {
      autoSave.cancel();
      await persistEventDraft();
      const response = await fetch(`/api/events/${encodeURIComponent(eventId)}/transition`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ to: target, expectedVersion: eventVersion }),
      });
      if (!response.ok) {
        const err = (await response.json().catch(() => ({}))) as { message?: string };
        showToast(err.message ?? t("alert.cannotSend"));
        return;
      }
      const updated = (await response.json().catch(() => ({}))) as {
        event?: { version: number; status: EventStatus };
      };
      if (updated.event) {
        eventVersion = updated.event.version;
        eventStatus = updated.event.status;
      } else {
        eventStatus = target;
      }
    } else {
      eventStatus = target;
    }
    showPublishConfirm = false;
    if (target === "a_valider") showToast(t("wf.sent"));
    else if (target === "publie") showToast(t("wf.published"));
    else showToast(t("wf.cancelled"));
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

  function populateInitialMapData(): void {
    if (!mapInstance || !mapReady || !network || !networkIndex) return;
    updateOverlayData(mapInstance, {
      sections: buildSectionsGeoJson(network, networkIndex),
      gateways: buildGatewaysGeoJson(networkIndex, gateways),
      places: buildPlacesGeoJson(places),
    });
    syncClosureLayers();
    syncAnalysisOverlays();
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
          if (activeStep !== "closures" && !forcingVia) {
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
          if (!network) return;
          const feat = ev.features?.[0];
          const sectionIdRaw = feat?.properties?.["sectionId"];
          const sectionId = typeof sectionIdRaw === "number" ? sectionIdRaw : Number(sectionIdRaw);
          if (!Number.isFinite(sectionId)) return;

          if (forcingVia && activeStep === "detours" && selectedDetourIndex !== null) {
            const targetDetour = activeProfileResult?.detours[selectedDetourIndex];
            if (targetDetour) {
              forcedVias = [
                ...forcedVias.filter(
                  (v) =>
                    !(
                      v.from === targetDetour.from &&
                      v.to === targetDetour.to &&
                      v.profile === selectedProfile
                    ),
                ),
                {
                  profile: selectedProfile,
                  from: targetDetour.from,
                  to: targetDetour.to,
                  viaSectionId: sectionId,
                },
              ];
              forcingVia = false;
              void runCalculation(false);
            }
            return;
          }

          if (activeStep !== "closures") return;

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
          eventTitle = "Brocante de printemps";
          editorState = createEditorState(createDemoClosures(netData));
        } else {
          eventTitle = t("events.new");
          editorState = createEditorState([]);
          try {
            const evRes = await fetch(`/api/events/${encodeURIComponent(eventId)}`);
            if (evRes.ok && !destroyed) {
              const detail = (await evRes.json()) as {
                event: {
                  slug: string;
                  name: string;
                  startsAt: string;
                  endsAt: string;
                  status: EventStatus;
                  version: number;
                  notes: string | null;
                };
                closures?: Array<{
                  id: string;
                  sectionRefs: string;
                  startOffset: number;
                  endOffset: number;
                  direction: "both" | "forward" | "backward";
                  startsAt: string | null;
                  endsAt: string | null;
                  excRiverains: number;
                  excSecours: number;
                  excBus: number;
                  excLivraisons: number;
                  label: string;
                }>;
                analysis?: { result: string } | null;
                alertAcks?: Array<{ alertKey: string; comment: string | null }>;
                signEdits?: Array<{
                  signKey: string;
                  action: "move" | "relabel" | "delete" | "add";
                  payload: string;
                }>;
                overlaps?: OverlapItem[];
              };
              eventSlug = detail.event.slug;
              eventTitle = detail.event.name;
              eventStart = detail.event.startsAt;
              eventEnd = detail.event.endsAt;
              eventStatus = detail.event.status;
              eventVersion = detail.event.version;
              eventNotes = detail.event.notes ?? "";
              overlaps = detail.overlaps ?? [];

              if (Array.isArray(detail.closures) && detail.closures.length > 0) {
                const tol = 2e-5;
                const hydrated: EditorClosure[] = [];
                for (const row of detail.closures) {
                  let refs: Array<{ a: [number, number]; b: [number, number] }> = [];
                  try {
                    refs = JSON.parse(row.sectionRefs) as Array<{
                      a: [number, number];
                      b: [number, number];
                    }>;
                  } catch {
                    refs = [];
                  }
                  const sectionIds: number[] = [];
                  for (const ref of refs) {
                    const matched = netData.sections.find((sec) => {
                      const fwd =
                        Math.abs(ref.a[0] - sec.ref.a[0]) <= tol &&
                        Math.abs(ref.a[1] - sec.ref.a[1]) <= tol &&
                        Math.abs(ref.b[0] - sec.ref.b[0]) <= tol &&
                        Math.abs(ref.b[1] - sec.ref.b[1]) <= tol;
                      const rev =
                        Math.abs(ref.a[0] - sec.ref.b[0]) <= tol &&
                        Math.abs(ref.a[1] - sec.ref.b[1]) <= tol &&
                        Math.abs(ref.b[0] - sec.ref.a[0]) <= tol &&
                        Math.abs(ref.b[1] - sec.ref.a[1]) <= tol;
                      return fwd || rev;
                    });
                    if (matched && !sectionIds.includes(matched.id)) {
                      sectionIds.push(matched.id);
                    }
                  }
                  if (sectionIds.length > 0) {
                    const isDepartmentalRoad = sectionIds.some((sid) => {
                      const refRoute = netData.sections.find((s) => s.id === sid)?.ref_route;
                      return Boolean(refRoute && /^D\s*\d+/i.test(refRoute.trim()));
                    });
                    hydrated.push({
                      id: row.id,
                      sectionIds,
                      label: row.label,
                      direction: row.direction,
                      startOffset: row.startOffset,
                      endOffset: row.endOffset,
                      startsAt: row.startsAt,
                      endsAt: row.endsAt,
                      isDepartmentalRoad,
                      exceptions: {
                        riverains: row.excRiverains === 1,
                        secours: row.excSecours === 1,
                        bus: row.excBus === 1,
                        livraisons: row.excLivraisons === 1,
                      },
                    });
                  }
                }
                if (hydrated.length > 0) {
                  editorState = createEditorState(hydrated);
                }
              }

              if (Array.isArray(detail.alertAcks) && detail.alertAcks.length > 0) {
                const acks: Record<string, { checked: boolean; comment: string }> = {};
                for (const ack of detail.alertAcks) {
                  acks[ack.alertKey] = { checked: true, comment: ack.comment ?? "" };
                }
                alertAckMap = acks;
              }

              if (Array.isArray(detail.signEdits) && detail.signEdits.length > 0) {
                signEdits = detail.signEdits.map((se) => {
                  let parsedPayload: Record<string, unknown> = {};
                  try {
                    parsedPayload = JSON.parse(se.payload) as Record<string, unknown>;
                  } catch {
                    parsedPayload = {};
                  }
                  return { signKey: se.signKey, action: se.action, payload: parsedPayload };
                });
              }

              if (detail.analysis?.result) {
                try {
                  analysis = JSON.parse(detail.analysis.result) as AnalysisResult;
                  hasCalculated = true;
                  calcOutdated = false;
                } catch {
                  // Ignore malformed stored analysis
                }
              }
            }
          } catch {
            // Keep offline draft fallback
          }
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
    autoSave.cancel();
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
  <TopBar activeNav="events" userName={data.user?.name} />

  <div class="editor-workspace">
    <!-- Left docked 400 px panel (design.md §5.1) -->
    <aside class="editor-panel" aria-label={eventTitle}>
      <div class="panel-header">
        <a class="panel-back t-small" href={resolve("/(staff)/app/evenements")}>
          ← {t("event.back")}
        </a>
        <h1 class="panel-title t-h2">{eventTitle}</h1>
        <p class="panel-schedule t-small">{eventShortSchedule}</p>
        <div class="panel-status-row">
          <StatusBadge status={eventStatus} />
          {#if savedIndicator}
            <span class="t-small panel-saved">{t("event.saved")}</span>
          {/if}
        </div>
        {#if !isDemo && eventStatus === "a_valider"}
          <div class="panel-wf-banner">
            <a
              class="t-small panel-wf-link"
              href={resolve("/(staff)/app/evenements/[id]/validation", { id: eventId })}
            >
              {t("wf.approve")} / {t("wf.return")} →
            </a>
          </div>
        {:else if !isDemo && eventStatus === "valide"}
          <div class="panel-wf-banner">
            <Button
              variant="secondary"
              onclick={() => {
                showPublishConfirm = !showPublishConfirm;
              }}
            >
              {t("wf.publish")}
            </Button>
            {#if showPublishConfirm}
              <p class="t-small">{t("wf.publish.confirm")}</p>
              <Button variant="primary" onclick={() => void handleTransition("publie")}>
                {t("wf.publish")}
              </Button>
            {/if}
          </div>
        {:else if !isDemo && (eventStatus === "publie" || eventStatus === "en_cours") && eventSlug}
          <div class="panel-wf-banner">
            <a
              class="t-small panel-wf-link"
              href={resolve("/(public)/evenements/[slug]", { slug: eventSlug })}
            >
              {t("pub.index.title")} →
            </a>
          </div>
        {/if}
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
          4 {t("step.signs")}{#if hasCalculated}
            · {signsList.length}{/if}
        </button>
      </div>

      <!-- Step body -->
      <div class="panel-body">
        {#if calcError}
          <div class="panel-banner panel-banner--error" role="alert">
            {calcError}
          </div>
        {/if}

        {#if eventStatus === "valide"}
          <p class="panel-banner t-small">{t("wf.editAfterApproval")}</p>
        {/if}

        {#each overlaps as ov (ov.eventId)}
          <p class="panel-banner t-small">
            {t("closure.overlap", {
              name: ov.name,
              dates: formatDateRangeFr(ov.startsAt, ov.endsAt),
            })}
          </p>
        {/each}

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
                  windowText={closure.startsAt && closure.endsAt
                    ? `${formatTimeFr(closure.startsAt)} – ${formatTimeFr(closure.endsAt)}`
                    : eventWindowText}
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

                {#if expandedClosureId === closure.id}
                  <div class="closure-details">
                    <fieldset class="details-fieldset">
                      <legend class="t-small details-legend">{t("closure.direction.label")}</legend>
                      <select
                        class="details-input"
                        aria-label={t("closure.direction.label")}
                        value={closure.direction}
                        onchange={(e) => {
                          const dir = (e.currentTarget as HTMLSelectElement)
                            .value as ClosureDirection;
                          handleUpdateClosure(closure.id, { direction: dir });
                        }}
                      >
                        <option value="both">{t("closure.direction.both")}</option>
                        <option value="forward">
                          {t("closure.direction.one", { direction: "A → B" })}
                        </option>
                        <option value="backward">
                          {t("closure.direction.one", { direction: "B → A" })}
                        </option>
                      </select>
                    </fieldset>

                    <fieldset class="details-fieldset">
                      <legend class="t-small details-legend">{t("closure.exceptions.label")}</legend
                      >
                      <div class="details-checks">
                        <label class="details-check t-small">
                          <input
                            type="checkbox"
                            checked={closure.exceptions.riverains}
                            onchange={(e) =>
                              handleUpdateClosure(closure.id, {
                                exceptions: {
                                  riverains: (e.currentTarget as HTMLInputElement).checked,
                                },
                              })}
                          />
                          <span>{t("closure.exceptions.riverains")}</span>
                        </label>
                        <label class="details-check t-small">
                          <input
                            type="checkbox"
                            checked={closure.exceptions.secours}
                            onchange={(e) =>
                              handleUpdateClosure(closure.id, {
                                exceptions: {
                                  secours: (e.currentTarget as HTMLInputElement).checked,
                                },
                              })}
                          />
                          <span>{t("closure.exceptions.secours")}</span>
                        </label>
                        <label class="details-check t-small">
                          <input
                            type="checkbox"
                            checked={closure.exceptions.bus}
                            onchange={(e) =>
                              handleUpdateClosure(closure.id, {
                                exceptions: {
                                  bus: (e.currentTarget as HTMLInputElement).checked,
                                },
                              })}
                          />
                          <span>{t("closure.exceptions.bus")}</span>
                        </label>
                        <label class="details-check t-small">
                          <input
                            type="checkbox"
                            checked={closure.exceptions.livraisons}
                            onchange={(e) =>
                              handleUpdateClosure(closure.id, {
                                exceptions: {
                                  livraisons: (e.currentTarget as HTMLInputElement).checked,
                                },
                              })}
                          />
                          <span>{t("closure.exceptions.livraisons")}</span>
                        </label>
                      </div>
                    </fieldset>

                    <div class="details-range-row">
                      <label class="t-small details-range">
                        <span
                          >{t("event.start.label")} ({Math.round((closure.startOffset ?? 0) * 100)} %)</span
                        >
                        <input
                          type="range"
                          min="0"
                          max="90"
                          step="5"
                          value={Math.round((closure.startOffset ?? 0) * 100)}
                          onchange={(e) =>
                            handleUpdateClosure(closure.id, {
                              startOffset:
                                Number((e.currentTarget as HTMLInputElement).value) / 100,
                            })}
                        />
                      </label>
                      <label class="t-small details-range">
                        <span
                          >{t("event.end.label")} ({Math.round((closure.endOffset ?? 1) * 100)} %)</span
                        >
                        <input
                          type="range"
                          min="10"
                          max="100"
                          step="5"
                          value={Math.round((closure.endOffset ?? 1) * 100)}
                          onchange={(e) =>
                            handleUpdateClosure(closure.id, {
                              endOffset: Number((e.currentTarget as HTMLInputElement).value) / 100,
                            })}
                        />
                      </label>
                    </div>
                  </div>
                {/if}
              {/each}
            </div>
          {/if}
        {:else if activeStep === "detours"}
          <div class="detours-controls">
            <SegmentedControl
              options={profileOptions}
              value={selectedProfile}
              onchange={handleProfileChange}
              ariaLabel={t("step.detours")}
            />
          </div>

          {#if selectedDetourIndex !== null}
            <div class="force-via-bar">
              <Button
                variant="secondary"
                ariaPressed={forcingVia}
                onclick={() => {
                  forcingVia = !forcingVia;
                }}
              >
                {t("detour.force")}
              </Button>
              {#if forcingVia}
                <p class="t-small panel-hint">{t("detour.force.hint")}</p>
              {/if}
            </div>
          {/if}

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
            {#if blockingAlerts.length > 0}
              <section class="alerts-group" aria-labelledby="alerts-blocking-heading">
                <h2 id="alerts-blocking-heading" class="t-h3">{t("alert.blocking")}</h2>
                <p class="t-small panel-hint">{t("alert.cannotSend")}</p>
                <div class="alerts-list">
                  {#each blockingAlerts as alert (alert.key)}
                    <WarningRow
                      severity="blocking"
                      title={formatAlertMessage(alert)}
                      onShowOnMap={() => flyToCoords(extractCoordsFromAlert(alert))}
                    />
                  {/each}
                </div>
              </section>
            {/if}

            {#if checkAlerts.length > 0}
              <section class="alerts-group" aria-labelledby="alerts-check-heading">
                <h2 id="alerts-check-heading" class="t-h3">{t("alert.check")}</h2>
                <div class="alerts-list">
                  {#each checkAlerts as alert (alert.key)}
                    {@const ack = alertAckMap[alert.key] ?? { checked: false, comment: "" }}
                    <WarningRow
                      severity="check"
                      title={formatAlertMessage(alert)}
                      checked={ack.checked}
                      comment={ack.comment}
                      onCheckChange={(checked) => {
                        alertAckMap = {
                          ...alertAckMap,
                          [alert.key]: { ...ack, checked },
                        };
                        if (!isDemo && data.user) autoSave.schedule();
                      }}
                      onCommentChange={(comment) => {
                        alertAckMap = {
                          ...alertAckMap,
                          [alert.key]: { ...ack, comment },
                        };
                        if (!isDemo && data.user) autoSave.schedule();
                      }}
                      onShowOnMap={() => flyToCoords(extractCoordsFromAlert(alert))}
                    />
                  {/each}
                </div>
              </section>
            {/if}
          {/if}
        {:else}
          <div class="signs-toolbar">
            <Button variant="secondary" onclick={handleAddManualSign}>
              {t("sign.add")}
            </Button>
            <p class="t-small panel-hint">{t("sign.move.hint")}</p>
          </div>

          {#if signsList.length === 0}
            <EmptyState message={t("sign.move.hint")} />
          {:else}
            <div class="signs-list">
              {#each signsList as sign (sign.key)}
                <div class="sign-row">
                  <div class="sign-row__top">
                    <span class="sign-num t-figure">{sign.number}</span>
                    <button
                      type="button"
                      class="sign-row__title"
                      onclick={() => flyToCoords([[sign.lon, sign.lat]])}
                    >
                      <span class="t-street">{sign.street}</span>
                      <span class="t-small panel-hint">{t(`sign.type.${sign.type}`)}</span>
                    </button>
                    <Button variant="quiet" onclick={() => handleDeleteSign(sign.key)}>
                      {t("sign.delete")}
                    </Button>
                  </div>
                  <input
                    type="text"
                    class="details-input"
                    aria-label={t(`sign.type.${sign.type}`)}
                    value={sign.label}
                    onchange={(e) =>
                      handleRelabelSign(sign.key, (e.currentTarget as HTMLInputElement).value)}
                  />
                </div>
              {/each}
            </div>
          {/if}

          <section class="exports-box" aria-labelledby="exports-heading">
            <h2 id="exports-heading" class="t-h3">{t("export.title")}</h2>
            <ul class="exports-links">
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(eventId)}/export?type=pdf-a4"
                >
                  {t("export.pdf.a4")}
                </a>
              </li>
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(eventId)}/export?type=pdf-a3"
                >
                  {t("export.pdf.a3")}
                </a>
              </li>
              <li>
                <a href="{resolve('/')}api/events/{encodeURIComponent(eventId)}/export?type=png">
                  {t("export.png")}
                </a>
              </li>
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(
                    eventId,
                  )}/export?type=geojson"
                >
                  {t("export.geojson")}
                </a>
              </li>
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(
                    eventId,
                  )}/export?type=signs-pdf"
                >
                  {t("sign.export.pdf")}
                </a>
              </li>
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(
                    eventId,
                  )}/export?type=signs-csv"
                >
                  {t("sign.export.csv")}
                </a>
              </li>
              <li>
                <a
                  href="{resolve('/')}api/events/{encodeURIComponent(eventId)}/export?type=qr-svg"
                >
                  {t("export.qr")}
                </a>
              </li>
            </ul>

            <div class="workflow-links">
              <a
                class="t-small"
                href={resolve("/(staff)/app/evenements/[id]/validation", { id: eventId })}
              >
                {t("wf.approve")}
              </a>

              {#if eventStatus === "valide"}
                <Button
                  variant="secondary"
                  onclick={() => {
                    showPublishConfirm = !showPublishConfirm;
                  }}
                >
                  {t("wf.publish")}
                </Button>
              {/if}

              {#if showPublishConfirm}
                <div class="panel-banner">
                  <p class="t-small">{t("wf.publish.confirm")}</p>
                  <Button variant="secondary" onclick={() => void handleTransition("publie")}>
                    {t("wf.publish")}
                  </Button>
                </div>
              {/if}

              {#if eventStatus !== "annule"}
                <Button variant="danger" onclick={() => void handleTransition("annule")}>
                  {t("wf.cancel")}
                </Button>
              {/if}
            </div>

            {#if eventStatus === "termine"}
              <div class="notes-box">
                <label class="t-small" for="wf-notes">{t("wf.notes")}</label>
                <p class="t-small panel-hint">{t("wf.notes.hint")}</p>
                <textarea
                  id="wf-notes"
                  rows="3"
                  class="details-input"
                  bind:value={eventNotes}
                  oninput={() => {
                    if (!isDemo && data.user) autoSave.schedule();
                  }}
                ></textarea>
              </div>
            {/if}
          </section>
        {/if}
      </div>

      <!-- Pinned footer with THE single yellow primary button (design.md §5.1 & §6) -->
      <div class="panel-footer">
        {#if showSendAsPrimary}
          <Button variant="primary" fullWidth onclick={() => void handleTransition("a_valider")}>
            {t("wf.send")}
          </Button>
        {:else}
          <Button
            variant="primary"
            fullWidth
            disabled={isCalculating || !network || editorState.closures.length === 0}
            onclick={() => void runCalculation(true)}
          >
            {isCalculating ? t("calc.running") : t("calc.run")}
          </Button>
        {/if}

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

  .panel-status-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: var(--s-1);
  }

  .panel-saved {
    color: var(--c-green);
  }

  .panel-wf-banner {
    margin-top: var(--s-2);
    padding: var(--s-2) var(--s-3);
    background-color: var(--c-stone);
    border-left: 3px solid var(--c-river);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .panel-wf-link {
    color: var(--c-river);
    font-weight: 600;
    text-decoration: none;
  }

  .panel-wf-link:hover {
    text-decoration: underline;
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
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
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

  .closure-details {
    padding: var(--s-3);
    background-color: var(--c-stone);
    border-bottom: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .details-fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
  }

  .details-legend {
    color: var(--c-slate);
    font-weight: 600;
  }

  .details-input {
    width: 100%;
    min-height: 36px;
    padding: var(--s-1) var(--s-2);
    background-color: var(--c-paper);
    color: var(--c-slate);
    border: 1px solid var(--c-line);
    border-radius: var(--r-control);
    font: var(--t-small);
  }

  .details-checks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-1) var(--s-2);
  }

  .details-check {
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
    cursor: pointer;
  }

  .details-range-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--s-2);
  }

  .details-range {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .detours-controls {
    padding-bottom: var(--s-2);
  }

  .force-via-bar {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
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

  .detour-row__route,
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

  .alerts-group {
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .alerts-list {
    border-top: 1px solid var(--c-line);
  }

  .signs-toolbar {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
  }

  .signs-list {
    border-top: 1px solid var(--c-line);
  }

  .sign-row {
    padding: var(--s-2) 0;
    border-bottom: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
  }

  .sign-row__top {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }

  .sign-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-sign);
    background-color: var(--c-yellow);
    border: 2px solid var(--c-slate);
    font-size: 0.75rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .sign-row__title {
    flex: 1 1 auto;
    min-width: 0;
    border: 0;
    background: transparent;
    padding: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    text-align: left;
    cursor: pointer;
  }

  .exports-box {
    padding-top: var(--s-4);
    border-top: 1px solid var(--c-line);
    display: flex;
    flex-direction: column;
    gap: var(--s-3);
  }

  .exports-links {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    font: var(--t-small);
  }

  .workflow-links {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s-2);
    padding-top: var(--s-2);
    border-top: 1px solid var(--c-line);
  }

  .notes-box {
    display: flex;
    flex-direction: column;
    gap: var(--s-1);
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
