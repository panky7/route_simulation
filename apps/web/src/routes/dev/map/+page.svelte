<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type * as maplibregl from "maplibre-gl";
  import "maplibre-gl/dist/maplibre-gl.css";
  import { initMapLibre } from "$lib/map/browser.js";
  import {
    CHATEAU_LANDON_BOUNDS,
    CHATEAU_LANDON_CENTER,
    OSM_ATTRIBUTION,
    createBasemapStyle,
    ensureOverlayLayers,
    registerMapPatterns,
  } from "$lib/map/index.js";

  let container: HTMLDivElement | undefined;
  let map: maplibregl.Map | null = null;
  let mapReady = $state(false);
  let tileError = $state<string | null>(null);

  onMount(() => {
    if (!container) return;

    const ml = initMapLibre();
    const origin = window.location.origin;

    map = new ml.Map({
      container,
      style: createBasemapStyle(origin),
      center: CHATEAU_LANDON_CENTER,
      zoom: 14,
      maxBounds: CHATEAU_LANDON_BOUNDS,
      attributionControl: false,
    });

    map.on("load", () => {
      if (!map) return;
      registerMapPatterns(map);
      ensureOverlayLayers(map);
      mapReady = true;
    });

    map.on("error", (ev: maplibregl.ErrorEvent) => {
      const msg = ev.error instanceof Error ? ev.error.message : String(ev.error ?? "Erreur carte");
      tileError = msg;
    });
  });

  onDestroy(() => {
    map?.remove();
    map = null;
  });
</script>

<svelte:head>
  <title>Fond de carte — Château-Landon</title>
</svelte:head>

<main class="basemap-page">
  <div
    bind:this={container}
    class="map-canvas"
    role="region"
    aria-label="Carte de Château-Landon"
    data-testid="basemap-container"
    data-ready={mapReady ? "true" : "false"}
  ></div>
  <footer class="map-attribution" data-testid="osm-attribution">
    {OSM_ATTRIBUTION}
  </footer>
  {#if tileError}
    <p class="map-error" role="alert">{tileError}</p>
  {/if}
</main>

<style>
  .basemap-page {
    position: relative;
    width: 100vw;
    height: 100vh;
    margin: 0;
    background: #e8ebe8;
    font-family: sans-serif;
  }
  .map-canvas {
    width: 100%;
    height: 100%;
  }
  .map-attribution {
    position: absolute;
    right: 12px;
    bottom: 8px;
    background: rgba(248, 249, 247, 0.92);
    color: #1e2a36;
    border: 1px solid #d2d7d3;
    padding: 3px 8px;
    font-size: 12px;
  }
  .map-error {
    position: absolute;
    left: 12px;
    top: 12px;
    background: #f8f9f7;
    color: #d3122b;
    border-left: 4px solid #d3122b;
    padding: 6px 10px;
    font-size: 13px;
  }
</style>
