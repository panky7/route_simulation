import * as Comlink from "comlink";
import {
  buildRoutingGraph,
  computeProfileDetours,
  type ClosureInput,
  type Gateway,
  type NetworkBuild,
  type Place,
  type RoutingGraph,
} from "@deviation/engine";
import type {
  ComputeDetoursResponse,
  EngineWorkerApi,
  LoadNetworkSummary,
} from "./engine.worker.js";

export interface EngineClient {
  loadNetwork(
    network: NetworkBuild,
    gateways: Gateway[],
    places: Place[],
  ): Promise<LoadNetworkSummary>;
  computeCarDetours(closures: ClosureInput[]): Promise<ComputeDetoursResponse>;
  terminate(): void;
}

/**
 * Synchronous/in-process fallback implementing the exact same EngineClient contract
 * (used in Node/Vitest tests or environments without Web Workers).
 */
export function createInlineEngineClient(): EngineClient {
  let graph: RoutingGraph | null = null;
  let cachedGateways: Gateway[] = [];
  let cachedPlaces: Place[] = [];

  return {
    async loadNetwork(network, gateways, places): Promise<LoadNetworkSummary> {
      graph = buildRoutingGraph(network);
      cachedGateways = [...gateways];
      cachedPlaces = [...places];
      return {
        buildId: network.buildId,
        sectionCount: network.sections.length,
        edgeCount: network.edges.length,
      };
    },
    async computeCarDetours(closures): Promise<ComputeDetoursResponse> {
      if (!graph) {
        throw new Error("Réseau non chargé.");
      }
      const start = performance.now();
      const result = computeProfileDetours(graph, cachedGateways, cachedPlaces, closures, {
        profile: "car",
      });
      const durationMs = Math.round((performance.now() - start) * 10) / 10;
      return { result, durationMs };
    },
    terminate(): void {
      graph = null;
      cachedGateways = [];
      cachedPlaces = [];
    },
  };
}

/**
 * Spawns the dedicated Comlink Web Worker wrapping `@deviation/engine` so routing
 * never blocks the main UI thread (REQ-DEV-06).
 */
export function createEngineWorkerClient(): EngineClient {
  if (typeof Worker === "undefined") {
    return createInlineEngineClient();
  }

  const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), {
    type: "module",
  });
  const remote = Comlink.wrap<EngineWorkerApi>(worker);

  return {
    async loadNetwork(network, gateways, places): Promise<LoadNetworkSummary> {
      return remote.loadNetwork(network, gateways, places);
    },
    async computeCarDetours(closures): Promise<ComputeDetoursResponse> {
      return remote.computeCarDetours(closures);
    },
    terminate(): void {
      remote[Comlink.releaseProxy]();
      worker.terminate();
    },
  };
}
