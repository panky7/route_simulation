import * as Comlink from "comlink";
import {
  buildRoutingGraph,
  computeProfileDetours,
  type ClosureInput,
  type Gateway,
  type NetworkBuild,
  type Place,
  type ProfileResult,
  type RoutingGraph,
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

export interface EngineWorkerApi {
  loadNetwork(network: NetworkBuild, gateways: Gateway[], places: Place[]): LoadNetworkSummary;
  computeCarDetours(closures: ClosureInput[]): ComputeDetoursResponse;
}

let cachedGraph: RoutingGraph | null = null;
let cachedGateways: Gateway[] = [];
let cachedPlaces: Place[] = [];

const workerApi: EngineWorkerApi = {
  loadNetwork(network: NetworkBuild, gateways: Gateway[], places: Place[]): LoadNetworkSummary {
    cachedGraph = buildRoutingGraph(network);
    cachedGateways = gateways;
    cachedPlaces = places;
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
};

Comlink.expose(workerApi);
