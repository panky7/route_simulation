import * as Comlink from "comlink";
import {
  analyzeEvent,
  applyLocalCorrections,
  applySignEdits,
  buildRoutingGraph,
  computeProfileDetours,
  proposeSigns,
  type Address,
  type ClosureInput,
  type Gateway,
  type NetworkBuild,
  type Place,
  type ProfileResult,
  type RoutingGraph,
  type Sign,
  type SignEdit,
} from "@deviation/engine";
import type {
  AnalyzeEventResponse,
  AnalyzeEventWorkerOptions,
  ComputeDetoursResponse,
  EngineWorkerApi,
  LoadNetworkSummary,
} from "./engine.worker.js";

export interface EngineClient {
  loadNetwork(
    network: NetworkBuild,
    gateways: Gateway[],
    places: Place[],
    addresses?: Address[],
  ): Promise<LoadNetworkSummary>;
  computeCarDetours(closures: ClosureInput[]): Promise<ComputeDetoursResponse>;
  analyzeFullEvent(options: AnalyzeEventWorkerOptions): Promise<AnalyzeEventResponse>;
  proposeAndApplySigns(
    closures: ClosureInput[],
    carResult: ProfileResult,
    edits?: SignEdit[],
  ): Promise<Sign[]>;
  terminate(): void;
}

/**
 * Synchronous/in-process fallback implementing the exact same EngineClient contract
 * (used in Node/Vitest tests or environments without Web Workers).
 */
export function createInlineEngineClient(): EngineClient {
  let rawNetwork: NetworkBuild | null = null;
  let graph: RoutingGraph | null = null;
  let cachedGateways: Gateway[] = [];
  let cachedPlaces: Place[] = [];
  let cachedAddresses: Address[] = [];

  return {
    async loadNetwork(network, gateways, places, addresses = []): Promise<LoadNetworkSummary> {
      rawNetwork = network;
      graph = buildRoutingGraph(network);
      cachedGateways = [...gateways];
      cachedPlaces = [...places];
      cachedAddresses = [...addresses];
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
    async analyzeFullEvent(options): Promise<AnalyzeEventResponse> {
      if (!rawNetwork || !graph) {
        throw new Error("Réseau non chargé.");
      }
      const start = performance.now();
      const effectiveNetworkOrGraph: NetworkBuild | RoutingGraph =
        options.corrections && options.corrections.length > 0
          ? applyLocalCorrections(rawNetwork, options.corrections)
          : graph;
      const analysis = analyzeEvent({
        network: effectiveNetworkOrGraph,
        gateways: cachedGateways,
        places: cachedPlaces,
        addresses: cachedAddresses,
        closures: options.closures,
        settings: options.settings,
        forcedVias: options.forcedVias,
        signEdits: options.signEdits,
      });
      const durationMs = Math.round((performance.now() - start) * 10) / 10;
      return { analysis, durationMs };
    },
    async proposeAndApplySigns(closures, carResult, edits = []): Promise<Sign[]> {
      if (!graph) {
        throw new Error("Réseau non chargé.");
      }
      const proposed = proposeSigns(graph, cachedGateways, cachedPlaces, closures, carResult);
      const activeClosureIds = new Set(closures.map((c) => c.id));
      return edits.length > 0 ? applySignEdits(proposed, edits, activeClosureIds) : proposed;
    },
    terminate(): void {
      rawNetwork = null;
      graph = null;
      cachedGateways = [];
      cachedPlaces = [];
      cachedAddresses = [];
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
    async loadNetwork(network, gateways, places, addresses = []): Promise<LoadNetworkSummary> {
      return remote.loadNetwork(network, gateways, places, addresses);
    },
    async computeCarDetours(closures): Promise<ComputeDetoursResponse> {
      const plainClosures = JSON.parse(JSON.stringify(closures)) as ClosureInput[];
      return remote.computeCarDetours(plainClosures);
    },
    async analyzeFullEvent(options): Promise<AnalyzeEventResponse> {
      const plainOptions = JSON.parse(JSON.stringify(options)) as AnalyzeEventWorkerOptions;
      return remote.analyzeFullEvent(plainOptions);
    },
    async proposeAndApplySigns(closures, carResult, edits = []): Promise<Sign[]> {
      const plainClosures = JSON.parse(JSON.stringify(closures)) as ClosureInput[];
      const plainResult = JSON.parse(JSON.stringify(carResult)) as ProfileResult;
      const plainEdits = JSON.parse(JSON.stringify(edits)) as SignEdit[];
      return remote.proposeAndApplySigns(plainClosures, plainResult, plainEdits);
    },
    terminate(): void {
      remote[Comlink.releaseProxy]();
      worker.terminate();
    },
  };
}
