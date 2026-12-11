/**
 * Browser-side MapLibre GL JS initializer for Vite / SvelteKit bundles.
 * Sets the self-hosted MapLibre worker URL (via Vite `?url`) and registers the `pmtiles://` protocol.
 */

import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { registerPmtilesProtocol } from "./style.js";

let initialized = false;

export function initMapLibre(): typeof maplibregl {
  if (!initialized) {
    maplibregl.setWorkerUrl(maplibreWorkerUrl);
    registerPmtilesProtocol(maplibregl);
    initialized = true;
  }
  return maplibregl;
}
