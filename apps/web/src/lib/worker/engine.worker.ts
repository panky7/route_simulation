import * as Comlink from "comlink";
import {
  analyzeEvent,
  applyLocalCorrections,
  applySignEdits,
  buildRoutingGraph,
  computeProfileDetours,
  proposeSigns,
  type Address,
  type AnalysisResult,
  type ClosureInput,
  type EngineSettings,
  type ForcedViaInput,
  type Gateway,
  type LocalCorrection,
  type NetworkBuild,
  type Place,
  type ProfileResult,
  type RoutingGraph,
  type Sign,
  type SignEdit,
} from "@deviation/engine";

export interface LoadNetworkSummary {
  buildId: string;
  sectionCount: number;
  edgeCount: number;
}

export interface ComputeDetoursResponse {
  result: ProfileResult;
  durationMs: number;
}

export interface AnalyzeEventWorkerOptions {
  closures: ClosureInput[];
  settings?: Partial<EngineSettings>;
  forcedVias?: ForcedViaInput[];
  signEdits?: SignEdit[];
  corrections?: LocalCorrection[];
}

export interface AnalyzeEventResponse {
  analysis: AnalysisResult;
  durationMs: number;
}

export interface EngineWorkerApi {
  loadNetwork(
    network: NetworkBuild,
    gateways: Gateway[],
    places: Place[],
    addresses?: Address[],
  ): LoadNetworkSummary;
  computeCarDetours(closures: ClosureInput[]): ComputeDetoursResponse;
  analyzeFullEvent(options: AnalyzeEventWorkerOptions): AnalyzeEventResponse;
  proposeAndApplySigns(
    closures: ClosureInput[],
    carResult: ProfileResult,
    edits?: SignEdit[],
  ): Sign[];
}

let rawNetwork: NetworkBuild | null = null;
let cachedGraph: RoutingGraph | null = null;
let cachedGateways: Gateway[] = [];
let cachedPlaces: Place[] = [];
let cachedAddresses: Address[] = [];

const workerApi: EngineWorkerApi = {
  loadNetwork(
    network: NetworkBuild,
    gateways: Gateway[],
    places: Place[],
    addresses: Address[] = [],
  ): LoadNetworkSummary {
    rawNetwork = network;
    cachedGraph = buildRoutingGraph(network);
    cachedGateways = gateways;
    cachedPlaces = places;
    cachedAddresses = addresses;
    return {
      buildId: network.buildId,
      sectionCount: network.sections.length,
      edgeCount: network.edges.length,
    };
  },

  computeCarDetours(closures: ClosureInput[]): ComputeDetoursResponse {
    if (!cachedGraph) {
      throw new Error("Réseau non chargé dans le worker.");
    }
    const start = performance.now();
    const result = computeProfileDetours(cachedGraph, cachedGateways, cachedPlaces, closures, {
      profile: "car",
    });
    const durationMs = Math.round((performance.now() - start) * 10) / 10;
    return { result, durationMs };
  },

  analyzeFullEvent(options: AnalyzeEventWorkerOptions): AnalyzeEventResponse {
    if (!rawNetwork || !cachedGraph) {
      throw new Error("Réseau non chargé dans le worker.");
    }
    const start = performance.now();
    const effectiveNetworkOrGraph: NetworkBuild | RoutingGraph =
      options.corrections && options.corrections.length > 0
        ? applyLocalCorrections(rawNetwork, options.corrections)
        : cachedGraph;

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

  proposeAndApplySigns(
    closures: ClosureInput[],
    carResult: ProfileResult,
    edits: SignEdit[] = [],
  ): Sign[] {
    if (!cachedGraph) {
      throw new Error("Réseau non chargé dans le worker.");
    }
    const proposed = proposeSigns(cachedGraph, cachedGateways, cachedPlaces, closures, carResult);
    const activeClosureIds = new Set(closures.map((c) => c.id));
    return edits.length > 0 ? applySignEdits(proposed, edits, activeClosureIds) : proposed;
  },
};

Comlink.expose(workerApi);
