/**
 * Pipeline CLI orchestrating T-03 (fetch OSM & BAN), T-04 (build network, addresses, places,
 * gateways, brotli compression, engine fixture), and T-05 (printable workshop pack).
 *
 * Usage:
 *   tsx src/cli.ts fetch [--source=overpass|geofabrik-file]
 *   tsx src/cli.ts build
 *   tsx src/cli.ts workshop
 *   tsx src/cli.ts all
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { buildNetwork } from "./build-network.js";
import { fetchBanData } from "./fetch-ban.js";
import { fetchOsmData } from "./fetch-osm.js";
import { detectGateways } from "./gateways.js";
import { extractSensitivePlaces } from "./places.js";
import { parseBanCsv, snapAddresses } from "./snap-addresses.js";
import type {
  Address,
  CommuneBoundaryGeoJson,
  CommuneConfig,
  Gateway,
  NetworkBuild,
  OsmRawData,
  PipelineReport,
  Place,
} from "./types.js";
import { writeWorkshopPack } from "./workshop-report.js";

export const NETWORK_BROTLI_BUDGET_BYTES = 400 * 1024;

export type PipelinePaths = {
  repoRoot: string;
  configPath: string;
  rawOsmPath: string;
  rawBoundaryPath: string;
  rawBanPath: string;
  buildDir: string;
  reportsDir: string;
  fixtureDir: string;
};

export function resolvePipelinePaths(repoRoot: string): PipelinePaths {
  return {
    repoRoot,
    configPath: resolve(repoRoot, "config/commune.json"),
    rawOsmPath: resolve(repoRoot, "pipeline/raw/osm.json"),
    rawBoundaryPath: resolve(repoRoot, "pipeline/raw/commune-boundary.geojson"),
    rawBanPath: resolve(repoRoot, "pipeline/raw/ban.csv"),
    buildDir: resolve(repoRoot, "pipeline/build"),
    reportsDir: resolve(repoRoot, "pipeline/reports"),
    fixtureDir: resolve(repoRoot, "packages/engine/test/fixtures"),
  };
}

export async function loadCommuneConfig(configPath: string): Promise<CommuneConfig> {
  const text = await readFile(configPath, "utf8");
  return JSON.parse(text) as CommuneConfig;
}

export function compressNetworkBrotli(networkJson: string): Buffer {
  return brotliCompressSync(Buffer.from(networkJson, "utf8"), {
    params: {
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
    },
  });
}

export type RunBuildResult = {
  network: NetworkBuild;
  addresses: Address[];
  places: Place[];
  gateways: Gateway[];
  report: PipelineReport;
  communeBoundary: CommuneBoundaryGeoJson;
};

/**
 * Run T-04 build from `pipeline/raw/*` -> `pipeline/build/*` + engine fixture copy.
 */
export async function runBuildPipeline(paths: PipelinePaths): Promise<RunBuildResult> {
  const config = await loadCommuneConfig(paths.configPath);
  const [osmText, boundaryText, banText] = await Promise.all([
    readFile(paths.rawOsmPath, "utf8"),
    readFile(paths.rawBoundaryPath, "utf8"),
    readFile(paths.rawBanPath, "utf8"),
  ]);

  const osm = JSON.parse(osmText) as OsmRawData;
  const communeBoundary = JSON.parse(boundaryText) as CommuneBoundaryGeoJson;

  const built = buildNetwork({
    osm,
    config,
    communeBoundary,
  });

  const rawAddresses = parseBanCsv(banText);
  const snapped = snapAddresses(rawAddresses, built.network);
  const places = extractSensitivePlaces(osm, built.network, {
    communeBoundary,
    communeOnly: true,
  });

  const communeBbox = communeBoundary.properties.bbox;
  const communeCenter: [number, number] = [
    (communeBbox[0] + communeBbox[2]) / 2,
    (communeBbox[1] + communeBbox[3]) / 2,
  ];
  const gateways = detectGateways(built.network, {
    studyBbox: communeBoundary.properties.studyBbox,
    sectionDestinations: built.sectionDestinations,
    communeCenter,
  });

  const networkJson = JSON.stringify(built.network);
  const networkBrotli = compressNetworkBrotli(networkJson);

  const report: PipelineReport = {
    buildId: built.network.buildId,
    osmTimestamp: built.network.osmTimestamp,
    communeName: config.name,
    insee: config.insee,
    bufferKm: config.bufferKm,
    stats: {
      nodes: built.network.nodes.length,
      sections: built.network.sections.length,
      sectionsInCommune: built.network.sections.filter((s) => s.inCommune).length,
      edges: built.network.edges.length,
      turnRestrictions: built.network.turnRestrictions.length,
      addressesTotal: rawAddresses.length,
      addressesSnapped: snapped.snappedCount,
      addressesUnsnapped: snapped.unsnappedCount,
      places: places.length,
      gateways: gateways.length,
      networkJsonBytes: Buffer.byteLength(networkJson, "utf8"),
      networkBrotliBytes: networkBrotli.byteLength,
    },
    oneWayStreets: built.oneWayStreets,
    limitedStreets: built.limitedStreets,
    warnings: built.warnings,
    unsnappedAddresses: snapped.unsnapped,
  };

  await mkdir(paths.buildDir, { recursive: true });
  await mkdir(paths.fixtureDir, { recursive: true });

  await Promise.all([
    writeFile(resolve(paths.buildDir, "network.json"), networkJson, "utf8"),
    writeFile(resolve(paths.buildDir, "network.json.br"), networkBrotli),
    writeFile(resolve(paths.buildDir, "addresses.json"), JSON.stringify(snapped.addresses), "utf8"),
    writeFile(resolve(paths.buildDir, "places.json"), JSON.stringify(places, null, 2), "utf8"),
    writeFile(resolve(paths.buildDir, "gateways.json"), JSON.stringify(gateways, null, 2), "utf8"),
    writeFile(resolve(paths.buildDir, "report.json"), JSON.stringify(report, null, 2), "utf8"),
    // Committed engine test fixture (M0 T-04 -> M1 golden tests)
    writeFile(
      resolve(paths.fixtureDir, "chateau-landon.network.json"),
      networkJson,
      "utf8",
    ),
    writeFile(
      resolve(paths.fixtureDir, "chateau-landon.places.json"),
      JSON.stringify(places, null, 2),
      "utf8",
    ),
    writeFile(
      resolve(paths.fixtureDir, "chateau-landon.gateways.json"),
      JSON.stringify(gateways, null, 2),
      "utf8",
    ),
  ]);

  if (networkBrotli.byteLength >= NETWORK_BROTLI_BUDGET_BYTES) {
    throw new Error(
      `network.json.br (${(networkBrotli.byteLength / 1024).toFixed(1)} KB) exceeds the 400 KB budget (technical-architecture.md §9).`,
    );
  }

  return {
    network: built.network,
    addresses: snapped.addresses,
    places,
    gateways,
    report,
    communeBoundary,
  };
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? "build";
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, "../..");
  const paths = resolvePipelinePaths(repoRoot);
  const config = await loadCommuneConfig(paths.configPath);

  if (command === "fetch" || command === "all") {
    const sourceArg = process.argv.find((a) => a.startsWith("--source="))?.split("=")[1];
    const source = sourceArg === "geofabrik-file" ? "geofabrik-file" : "overpass";
    const localOsmJsonPath = process.argv.find((a) => a.startsWith("--osm="))?.split("=")[1];
    const localBoundaryPath = process.argv.find((a) => a.startsWith("--boundary="))?.split("=")[1];
    const localBanPath = process.argv.find((a) => a.startsWith("--ban="))?.split("=")[1];

    console.log(`[fetch-osm] Fetching OSM data for ${config.name} (INSEE ${config.insee}, +${config.bufferKm} km)...`);
    const osmRes = await fetchOsmData({
      config,
      rawOsmPath: paths.rawOsmPath,
      boundaryGeoJsonPath: paths.rawBoundaryPath,
      source,
      localOsmJsonPath,
      localBoundaryPath,
    });
    console.log(
      `[fetch-osm] Saved ${osmRes.osmElementCount} OSM elements (timestamp ${osmRes.osmTimestamp}), studyBbox=${JSON.stringify(osmRes.studyBbox)}`,
    );

    console.log(`[fetch-ban] Fetching BAN addresses for INSEE ${config.insee}...`);
    const banRes = await fetchBanData({
      insee: config.insee,
      outputPath: paths.rawBanPath,
      localCsvPath: localBanPath,
    });
    console.log(`[fetch-ban] Saved ${banRes.rowCount} BAN addresses from ${banRes.sourceUrl}`);
  }

  if (command === "build" || command === "all") {
    console.log("[build] Building network, snapping addresses, extracting places and gateways...");
    const res = await runBuildPipeline(paths);
    const s = res.report.stats;
    console.log(
      `[build] Done: ${s.nodes} nodes, ${s.sections} sections (${s.sectionsInCommune} in commune), ${s.edges} edges, ${s.turnRestrictions} turn restrictions`,
    );
    console.log(
      `[build] Addresses: ${s.addressesSnapped}/${s.addressesTotal} snapped (${s.addressesUnsnapped} unsnapped > 80 m) | Places: ${s.places} | Gateways: ${s.gateways}`,
    );
    console.log(
      `[build] network.json: ${(s.networkJsonBytes / 1024).toFixed(1)} KB raw, ${(s.networkBrotliBytes / 1024).toFixed(1)} KB brotli (budget < 400 KB)`,
    );

    if (command === "all") {
      const ws = await writeWorkshopPack(
        {
          config,
          network: res.network,
          report: res.report,
          places: res.places,
          gateways: res.gateways,
          communeBoundary: res.communeBoundary,
        },
        paths.reportsDir,
      );
      console.log(`[workshop] Generated ${ws.htmlPath}, ${ws.mdPath}, ${ws.geojsonPath}`);
    }
  } else if (command === "workshop") {
    const [networkText, reportText, placesText, gatewaysText, boundaryText] = await Promise.all([
      readFile(resolve(paths.buildDir, "network.json"), "utf8"),
      readFile(resolve(paths.buildDir, "report.json"), "utf8"),
      readFile(resolve(paths.buildDir, "places.json"), "utf8"),
      readFile(resolve(paths.buildDir, "gateways.json"), "utf8"),
      readFile(paths.rawBoundaryPath, "utf8"),
    ]);

    const ws = await writeWorkshopPack(
      {
        config,
        network: JSON.parse(networkText) as NetworkBuild,
        report: JSON.parse(reportText) as PipelineReport,
        places: JSON.parse(placesText) as Place[],
        gateways: JSON.parse(gatewaysText) as Gateway[],
        communeBoundary: JSON.parse(boundaryText) as CommuneBoundaryGeoJson,
      },
      paths.reportsDir,
    );
    console.log(`[workshop] Generated ${ws.htmlPath}, ${ws.mdPath}, ${ws.geojsonPath}`);
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  });
}
