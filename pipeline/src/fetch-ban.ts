/**
 * T-03: Fetch official Base Adresse Nationale (BAN) addresses for a commune by INSEE code.
 *
 * Implements REQ-NET-09.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import type { FetchFn } from "./fetch-osm.js";
import type { CommuneConfig } from "./types.js";

/**
 * Derive the French department code from a 5-character INSEE commune code.
 * Handles Corsica (2A/2B) and DOM-TOM (97x/98x).
 */
export function departmentFromInsee(insee: string): string {
  const cleaned = insee.trim().toUpperCase();
  if (cleaned.startsWith("97") || cleaned.startsWith("98")) {
    return cleaned.slice(0, 3);
  }
  return cleaned.slice(0, 2);
}

/**
 * Candidate official BAN departmental CSV.gz URLs in priority order.
 */
export function getBanDepartmentUrls(insee: string): string[] {
  const dept = departmentFromInsee(insee);
  return [
    `https://adresse.data.gouv.fr/data/ban/adresses/latest/csv/adresses-${dept}.csv.gz`,
    `https://data.geopf.fr/telechargement/download/BAN/file/adresses-${dept}.csv.gz`,
  ];
}

/**
 * Split a CSV line respecting double quotes (RFC 4180).
 */
export function parseCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Detect whether a CSV header uses ';' (standard BAN) or ','.
 */
export function detectCsvDelimiter(headerLine: string): ";" | "," {
  const semiCount = (headerLine.match(/;/g) ?? []).length;
  const commaCount = (headerLine.match(/,/g) ?? []).length;
  return semiCount >= commaCount ? ";" : ",";
}

/**
 * Filter a full departmental BAN CSV text to only rows matching `insee` (preserving header).
 */
export function filterBanCsvByInsee(
  csvText: string,
  insee: string,
): { csv: string; rowCount: number } {
  const normalizedInsee = insee.trim().toUpperCase();
  const lines = csvText.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headerLine = lines[0]?.trim();
  if (!headerLine) {
    throw new Error("BAN CSV is empty (missing header row).");
  }

  const delimiter = detectCsvDelimiter(headerLine);
  const headers = parseCsvLine(headerLine, delimiter).map((h) => h.trim().toLowerCase());
  const inseeIdx = headers.indexOf("code_insee");
  if (inseeIdx === -1) {
    throw new Error(`BAN CSV header missing "code_insee" column: ${headerLine.slice(0, 120)}`);
  }

  const matchedLines: string[] = [headerLine];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.trim().length === 0) continue;
    const cols = parseCsvLine(line, delimiter);
    const code = cols[inseeIdx]?.trim().toUpperCase();
    if (code === normalizedInsee) {
      matchedLines.push(line);
    }
  }

  return {
    csv: `${matchedLines.join("\n")}\n`,
    rowCount: matchedLines.length - 1,
  };
}

export type FetchBanOptions = {
  insee: string;
  outputPath: string;
  urls?: readonly string[];
  localCsvPath?: string;
  fetchFn?: FetchFn;
};

export type FetchBanResult = {
  insee: string;
  rowCount: number;
  sourceUrl: string;
  outputPath: string;
};

/**
 * Download departmental BAN CSV.gz, decompress, filter to the commune INSEE code,
 * and write `pipeline/raw/ban.csv`.
 */
export async function fetchBanData(options: FetchBanOptions): Promise<FetchBanResult> {
  const { insee, outputPath } = options;

  let rawCsvText: string;
  let sourceUrl: string;

  if (options.localCsvPath) {
    const buf = await readFile(options.localCsvPath);
    rawCsvText = options.localCsvPath.endsWith(".gz")
      ? gunzipSync(buf).toString("utf8")
      : buf.toString("utf8");
    sourceUrl = options.localCsvPath;
  } else {
    const urls = options.urls ?? getBanDepartmentUrls(insee);
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    const errors: string[] = [];
    let fetchedText: string | null = null;
    let usedUrl = "";

    for (const url of urls) {
      try {
        const res = await fetchFn(url, {
          headers: {
            "User-Agent": "Deviation-Chateau-Landon/0.1 (Mairie de Chateau-Landon; BAN)",
          },
        });
        if (!res.ok) {
          errors.push(`${url}: HTTP ${res.status}`);
          continue;
        }
        const arrayBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        // Detect gzip magic bytes (0x1f 0x8b) so uncompressed fixtures also work seamlessly
        const isGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
        fetchedText = isGzip ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
        usedUrl = url;
        break;
      } catch (err) {
        errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (fetchedText === null) {
      throw new Error(`Failed to fetch BAN CSV from all candidate URLs:\n${errors.join("\n")}`);
    }
    rawCsvText = fetchedText;
    sourceUrl = usedUrl;
  }

  const { csv, rowCount } = filterBanCsvByInsee(rawCsvText, insee);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, csv, "utf8");

  return {
    insee,
    rowCount,
    sourceUrl,
    outputPath,
  };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isEntrypoint) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const config = JSON.parse(
    await readFile(resolve(repoRoot, "config/commune.json"), "utf8"),
  ) as CommuneConfig;
  const localCsvPath = process.argv.find((a) => a.startsWith("--ban="))?.split("=")[1];

  fetchBanData({
    insee: config.insee,
    outputPath: resolve(repoRoot, "pipeline/raw/ban.csv"),
    localCsvPath,
  })
    .then((res) => {
      console.log(
        `[fetch-ban] Saved ${res.rowCount} BAN addresses for INSEE ${res.insee} from ${res.sourceUrl}`,
      );
    })
    .catch((err: unknown) => {
      console.error(err);
      process.exitCode = 1;
    });
}
