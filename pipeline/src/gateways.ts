/**
 * T-04: Identify commune study-area gateways (entrées de commune) where drivable roads cross
 * the study-area boundary.
 *
 * Implements specs/data-model.md §2.3, specs/technical-architecture.md §5.3, and REQ-NET-11.
 */

import { bearingDeg, frenchCardinalDirection, pointInBbox, stableHash } from "./geo.js";
import type { Bbox, Gateway, HighwayClass, NetworkBuild, Section } from "./types.js";

/**
 * Gateway weight by road class per specs/technical-architecture.md §5.3:
 * primary/trunk 3, secondary 2, tertiary 1.5, other 1.
 */
export function gatewayWeightForClass(roadClass: HighwayClass): number {
  switch (roadClass) {
    case "motorway":
    case "trunk":
    case "primary":
      return 3;
    case "secondary":
      return 2;
    case "tertiary":
      return 1.5;
    case "unclassified":
    case "residential":
    case "living_street":
    case "service":
      return 1;
  }
}

/**
 * Compute the set of graph nodes connected to the commune interior via car-drivable sections.
 */
function findCommuneConnectedNodes(network: NetworkBuild): Set<number> {
  const edgeById = new Map(network.edges.map((e) => [e.id, e]));
  const adj = new Map<number, number[]>();
  const seedNodes: number[] = [];

  for (const section of network.sections) {
    const carEdges = section.edgeIds
      .map((eid) => edgeById.get(eid))
      .filter((e): e is NonNullable<typeof e> => e !== undefined && e.allow.car !== "no");
    if (carEdges.length === 0) continue;

    for (const edge of carEdges) {
      let aList = adj.get(edge.from);
      if (!aList) {
        aList = [];
        adj.set(edge.from, aList);
      }
      aList.push(edge.to);

      let bList = adj.get(edge.to);
      if (!bList) {
        bList = [];
        adj.set(edge.to, bList);
      }
      bList.push(edge.from);

      if (section.inCommune) {
        seedNodes.push(edge.from, edge.to);
      }
    }
  }

  // Fallback if no sections marked inCommune (e.g. small unit test graph)
  if (seedNodes.length === 0) {
    return new Set(network.nodes.map((n) => n.id));
  }

  const visited = new Set<number>();
  const queue: number[] = [];
  for (const n of seedNodes) {
    if (!visited.has(n)) {
      visited.add(n);
      queue.push(n);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    if (curr === undefined) break;
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return visited;
}

function buildGatewayName(
  section: Section,
  centerLon: number,
  centerLat: number,
  gatewayLon: number,
  gatewayLat: number,
  osmDestination?: string,
): string {
  const roadLabel = section.ref_route ?? section.name ?? "Route";
  if (osmDestination) {
    // OSM destination often uses ';' for multiple towns; take the first concise town name
    const primaryDest = osmDestination.split(";")[0]?.trim();
    if (primaryDest) {
      return `${roadLabel} vers ${primaryDest}`;
    }
  }
  const dir = frenchCardinalDirection(bearingDeg(centerLon, centerLat, gatewayLon, gatewayLat));
  return `${roadLabel} vers ${dir}`;
}

function buildGatewayStableId(section: Section, directionTag: "out_a" | "out_b"): string {
  const key = JSON.stringify({
    a: section.ref.a,
    b: section.ref.b,
    name: section.ref.name,
    dir: directionTag,
  });
  return `gw:${stableHash(key, 12)}`;
}

/**
 * Detect gateways where drivable roads cross the study-area boundary (`studyBbox`).
 */
export function detectGateways(
  network: NetworkBuild,
  options?: {
    studyBbox?: Bbox;
    sectionDestinations?: ReadonlyMap<number, string>;
    communeCenter?: [number, number];
  },
): Gateway[] {
  const studyBbox = options?.studyBbox ?? network.bbox;
  const centerLon = options?.communeCenter?.[0] ?? (studyBbox[0] + studyBbox[2]) / 2;
  const centerLat = options?.communeCenter?.[1] ?? (studyBbox[1] + studyBbox[3]) / 2;

  const nodeById = new Map(network.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(network.edges.map((e) => [e.id, e]));
  const connectedNodes = findCommuneConnectedNodes(network);

  // Exclude service driveways from automatic gateways unless a road is explicitly higher class
  const eligibleClasses = new Set<HighwayClass>([
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
  ]);

  const byNodeId = new Map<number, Gateway>();

  for (const section of network.sections) {
    if (!eligibleClasses.has(section.highway)) continue;
    const firstEdgeId = section.edgeIds[0];
    const firstEdge = firstEdgeId !== undefined ? edgeById.get(firstEdgeId) : undefined;
    if (!firstEdge) continue;

    const hasCarEdge = section.edgeIds.some((eid) => {
      const e = edgeById.get(eid);
      return e !== undefined && e.allow.car !== "no";
    });
    if (!hasCarEdge) continue;

    // Identify section endpoints in section geometry direction (a -> b)
    const startNodeId = firstEdge.forward ? firstEdge.from : firstEdge.to;
    const endNodeId = firstEdge.forward ? firstEdge.to : firstEdge.from;
    const startNode = nodeById.get(startNodeId);
    const endNode = nodeById.get(endNodeId);
    if (!startNode || !endNode) continue;

    if (!connectedNodes.has(startNodeId) && !connectedNodes.has(endNodeId)) continue;

    const startInside = pointInBbox(startNode.lon, startNode.lat, studyBbox);
    const endInside = pointInBbox(endNode.lon, endNode.lat, studyBbox);

    // Crosses study-area boundary: exactly one endpoint inside studyBbox and one outside
    if (startInside === endInside) continue;

    const outsideNode = startInside ? endNode : startNode;
    const directionTag: "out_a" | "out_b" = startInside ? "out_b" : "out_a";
    const weight = gatewayWeightForClass(section.highway);
    const name = buildGatewayName(
      section,
      centerLon,
      centerLat,
      outsideNode.lon,
      outsideNode.lat,
      options?.sectionDestinations?.get(section.id),
    );
    const id = buildGatewayStableId(section, directionTag);

    const candidate: Gateway = {
      id,
      name,
      nodeId: outsideNode.id,
      sectionRef: section.ref,
      roadClass: section.highway,
      weight,
      enabled: true,
    };

    const existing = byNodeId.get(outsideNode.id);
    if (!existing || candidate.weight > existing.weight) {
      byNodeId.set(outsideNode.id, candidate);
    }
  }

  const gateways = Array.from(byNodeId.values());
  gateways.sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    if (a.name !== b.name) return a.name.localeCompare(b.name, "fr");
    return a.id.localeCompare(b.id);
  });

  return gateways;
}
