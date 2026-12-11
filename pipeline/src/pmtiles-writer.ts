/**
 * Pure TypeScript PMTiles v3 archive writer (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md).
 * Produces single-file, clustered, gzip-compressed MVT PMTiles v3 archives readable by MapLibre + `pmtiles`.
 * Zero external dependencies — deterministic, strict TypeScript.
 */

import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

export type TileInput = {
  z: number;
  x: number;
  y: number;
  /** Uncompressed MVT protobuf bytes */
  mvt: Uint8Array;
};

export type PmtilesWriteOptions = {
  minZoom: number;
  maxZoom: number;
  /** [minLon, minLat, maxLon, maxLat] */
  bounds: [number, number, number, number];
  center: [number, number];
  centerZoom: number;
  metadata: Record<string, unknown>;
};

const TZ_VALUES = [
  0n,
  1n,
  5n,
  21n,
  85n,
  341n,
  1365n,
  5461n,
  21845n,
  87381n,
  349525n,
  1398101n,
  5592405n,
  22369621n,
  89478485n,
  357913941n,
  1431655765n,
  5726623061n,
  22906492245n,
  91625968981n,
  366503875925n,
  1466015503701n,
  5864062014805n,
  23456248059221n,
  93824992236885n,
] as const;

function rotateHilbert(n: bigint, x: bigint, y: bigint, rx: bigint, ry: bigint): [bigint, bigint] {
  if (ry === 0n) {
    let nx = x;
    let ny = y;
    if (rx === 1n) {
      nx = n - 1n - nx;
      ny = n - 1n - ny;
    }
    return [ny, nx];
  }
  return [x, y];
}

/**
 * Convert (z, x, y) into a PMTiles v3 Hilbert curve TileID (matches `pmtiles.zxyToTileId`).
 */
export function zxyToTileId(z: number, x: number, y: number): bigint {
  if (z === 0) return 0n;
  const base = TZ_VALUES[z] ?? 0n;
  const n = 1n << BigInt(z);
  let rx = 0n;
  let ry = 0n;
  let d = 0n;
  let tx = BigInt(x);
  let ty = BigInt(y);

  for (let s = n >> 1n; s > 0n; s >>= 1n) {
    rx = (tx & s) > 0n ? 1n : 0n;
    ry = (ty & s) > 0n ? 1n : 0n;
    d += s * s * ((3n * rx) ^ ry);
    [tx, ty] = rotateHilbert(n, tx, ty, rx, ry);
  }
  return base + d;
}

function writeVarint(value: bigint, out: number[]): void {
  let v = value;
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
}

type DirectoryEntry = {
  tileId: bigint;
  offset: bigint;
  length: bigint;
  runLength: bigint;
};

function serializeDirectory(entries: readonly DirectoryEntry[]): Uint8Array {
  const bytes: number[] = [];
  writeVarint(BigInt(entries.length), bytes);

  // 1. Delta-encoded tile IDs
  let lastId = 0n;
  for (const e of entries) {
    writeVarint(e.tileId - lastId, bytes);
    lastId = e.tileId;
  }

  // 2. Run lengths
  for (const e of entries) {
    writeVarint(e.runLength, bytes);
  }

  // 3. Lengths
  for (const e of entries) {
    writeVarint(e.length, bytes);
  }

  // 4. Offsets (contiguous optimization: 0 if offset === prev.offset + prev.length, else offset + 1)
  for (let i = 0; i < entries.length; i++) {
    const curr = entries[i];
    const prev = i > 0 ? entries[i - 1] : undefined;
    if (!curr) continue;
    if (prev && curr.offset === prev.offset + prev.length) {
      writeVarint(0n, bytes);
    } else {
      writeVarint(curr.offset + 1n, bytes);
    }
  }

  return Uint8Array.from(bytes);
}

/**
 * Assemble a complete, spec-compliant PMTiles v3 binary archive buffer.
 */
export function buildPmtilesV3Archive(
  tiles: readonly TileInput[],
  options: PmtilesWriteOptions,
): Buffer {
  // 1. Sort tiles by Hilbert TileID (clustered layout)
  const sorted = tiles
    .map((t) => ({ ...t, tileId: zxyToTileId(t.z, t.x, t.y) }))
    .sort((a, b) => (a.tileId < b.tileId ? -1 : a.tileId > b.tileId ? 1 : 0));

  // 2. Compress each MVT tile with gzip and deduplicate identical payloads
  const contentHashToSpan = new Map<string, { offset: bigint; length: bigint }>();
  const tileBuffers: Buffer[] = [];
  let tileDataCursor = 0n;

  const entries: DirectoryEntry[] = [];
  let addressedTiles = 0n;

  for (const tile of sorted) {
    const gz = gzipSync(tile.mvt, { level: 9 });
    const hash = createHash("sha256").update(gz).digest("hex");
    let span = contentHashToSpan.get(hash);
    if (!span) {
      span = { offset: tileDataCursor, length: BigInt(gz.byteLength) };
      contentHashToSpan.set(hash, span);
      tileBuffers.push(gz);
      tileDataCursor += span.length;
    }

    addressedTiles += 1n;

    // Run-length compress adjacent tile IDs sharing the exact same offset/length
    const prev = entries[entries.length - 1];
    if (
      prev &&
      prev.tileId + prev.runLength === tile.tileId &&
      prev.offset === span.offset &&
      prev.length === span.length
    ) {
      prev.runLength += 1n;
    } else {
      entries.push({
        tileId: tile.tileId,
        offset: span.offset,
        length: span.length,
        runLength: 1n,
      });
    }
  }

  // 3. Serialize & gzip root directory and JSON metadata
  const rootDirRaw = serializeDirectory(entries);
  const rootDirGz = gzipSync(rootDirRaw, { level: 9 });

  const metadataJson = Buffer.from(JSON.stringify(options.metadata), "utf8");
  const metadataGz = gzipSync(metadataJson, { level: 9 });

  // 4. Compute section offsets (Header is fixed 127 bytes)
  const HEADER_SIZE = 127n;
  const rootDirOffset = HEADER_SIZE;
  const rootDirLength = BigInt(rootDirGz.byteLength);
  const metadataOffset = rootDirOffset + rootDirLength;
  const metadataLength = BigInt(metadataGz.byteLength);
  const leafDirOffset = 0n;
  const leafDirLength = 0n;
  const tileDataOffset = metadataOffset + metadataLength;
  const tileDataLength = tileDataCursor;

  // 5. Write 127-byte PMTiles v3 header
  const header = Buffer.alloc(127);
  header.write("PMTiles", 0, "ascii");
  header.writeUInt8(3, 7); // Spec version 3
  header.writeBigUInt64LE(rootDirOffset, 8);
  header.writeBigUInt64LE(rootDirLength, 16);
  header.writeBigUInt64LE(metadataOffset, 24);
  header.writeBigUInt64LE(metadataLength, 32);
  header.writeBigUInt64LE(leafDirOffset, 40);
  header.writeBigUInt64LE(leafDirLength, 48);
  header.writeBigUInt64LE(tileDataOffset, 56);
  header.writeBigUInt64LE(tileDataLength, 64);
  header.writeBigUInt64LE(addressedTiles, 72);
  header.writeBigUInt64LE(BigInt(entries.length), 80);
  header.writeBigUInt64LE(BigInt(contentHashToSpan.size), 88);
  header.writeUInt8(1, 96); // clustered = true
  header.writeUInt8(2, 97); // internalCompression = gzip
  header.writeUInt8(2, 98); // tileCompression = gzip
  header.writeUInt8(1, 99); // tileType = MVT
  header.writeUInt8(options.minZoom, 100);
  header.writeUInt8(options.maxZoom, 101);
  header.writeInt32LE(Math.round(options.bounds[0] * 1e7), 102);
  header.writeInt32LE(Math.round(options.bounds[1] * 1e7), 106);
  header.writeInt32LE(Math.round(options.bounds[2] * 1e7), 110);
  header.writeInt32LE(Math.round(options.bounds[3] * 1e7), 114);
  header.writeUInt8(options.centerZoom, 118);
  header.writeInt32LE(Math.round(options.center[0] * 1e7), 119);
  header.writeInt32LE(Math.round(options.center[1] * 1e7), 123);

  return Buffer.concat([header, rootDirGz, metadataGz, ...tileBuffers]);
}
