/**
 * Programmatic MapLibre pattern & pictogram image generators (greyscale-safe per specs/design.md §4.1 & §5.7).
 *
 * Uses pure RGBA pixel buffers (`{ width, height, data }`) so image generation works identically
 * in browser MapLibre (`map.addImage`), headless Playwright PDF rendering, and Node Vitest unit tests
 * without requiring DOM `<canvas>` or external sprite sheets (REQ-PUB-06).
 */

import { MAP_COLORS } from "./style.js";

export type RgbaImage = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

export const PATTERN_NAMES = {
  closureStripes: "closure-stripes",
  closureStripesPrint: "closure-stripes-print",
  detourChevron: "detour-chevron",
  barrierIcon: "barrier-icon",
  signBarree: "sign-barree",
  signDeviation: "sign-deviation",
  signInfo: "sign-info",
} as const;

type Rgba = [number, number, number, number];

function hexToRgba(hex: string, alpha = 255): Rgba {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b, alpha];
}

function createBuffer(width: number, height: number): RgbaImage {
  return {
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  };
}

function setPixel(img: RgbaImage, x: number, y: number, color: Rgba): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const idx = (y * img.width + x) * 4;
  img.data[idx] = color[0];
  img.data[idx + 1] = color[1];
  img.data[idx + 2] = color[2];
  img.data[idx + 3] = color[3];
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function drawLineSegment(
  img: RgbaImage,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  halfWidth: number,
  color: Rgba,
): void {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - halfWidth - 1));
  const maxX = Math.min(img.width - 1, Math.ceil(Math.max(x1, x2) + halfWidth + 1));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - halfWidth - 1));
  const maxY = Math.min(img.height - 1, Math.ceil(Math.max(y1, y2) + halfWidth + 1));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (distToSegment(x + 0.5, y + 0.5, x1, y1, x2, y2) <= halfWidth) {
        setPixel(img, x, y, color);
      }
    }
  }
}

function drawRoundedRect(
  img: RgbaImage,
  pad: number,
  radius: number,
  borderWidth: number,
  fill: Rgba,
  border: Rgba,
): void {
  const w = img.width;
  const h = img.height;
  const x0 = pad;
  const y0 = pad;
  const x1 = w - pad;
  const y1 = h - pad;

  const signedDist = (
    px: number,
    py: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    r: number,
  ): number => {
    const cx = Math.max(left + r, Math.min(right - r, px));
    const cy = Math.max(top + r, Math.min(bottom - r, py));
    const dx = px - cx;
    const dy = py - cy;
    const outside = Math.hypot(dx, dy) - r;
    const insideX = Math.max(left - px, px - right);
    const insideY = Math.max(top - py, py - bottom);
    if (px >= left + r && px <= right - r && py >= top && py <= bottom) {
      return insideY;
    }
    if (py >= top + r && py <= bottom - r && px >= left && px <= right) {
      return insideX;
    }
    return outside;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = signedDist(x + 0.5, y + 0.5, x0, y0, x1, y1, radius);
      if (d <= 0) {
        if (d >= -borderWidth) {
          setPixel(img, x, y, border);
        } else {
          setPixel(img, x, y, fill);
        }
      }
    }
  }
}

/**
 * Seamless 45° red/white diagonal stripe pattern for closures (`design.md` §4.1).
 * `period` controls stripe repeat in pixels (16 px normal, 8 px for 2× print density per §5.7).
 */
export function createClosureStripesImage(options?: {
  size?: number;
  period?: number;
  stripeColorHex?: string;
}): RgbaImage {
  const size = options?.size ?? 32;
  const period = options?.period ?? 16;
  const stripeColor = hexToRgba(options?.stripeColorHex ?? MAP_COLORS.red);
  const white: Rgba = [255, 255, 255, 255];

  const img = createBuffer(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const diag = (x + y) % period;
      setPixel(img, x, y, diag < period / 2 ? stripeColor : white);
    }
  }
  return img;
}

/**
 * Crisp dark slate directional chevron pointing right (east = 0° line direction)
 * placed along yellow detour lines every 60 px (`design.md` §4.1).
 */
export function createDetourChevronImage(size = 24): RgbaImage {
  const img = createBuffer(size, size);
  const slate = hexToRgba(MAP_COLORS.slate);
  const midY = size / 2;
  const leftX = size * 0.28;
  const tipX = size * 0.76;
  const topY = size * 0.2;
  const botY = size * 0.8;
  const strokeHalf = Math.max(1.8, size * 0.1);

  drawLineSegment(img, leftX, topY, tipX, midY, strokeHalf, slate);
  drawLineSegment(img, leftX, botY, tipX, midY, strokeHalf, slate);
  return img;
}

/**
 * Barrier end-cap pictogram placed at closure ends (`design.md` §4.1).
 */
export function createBarrierIconImage(size = 28): RgbaImage {
  const img = createBuffer(size, size);
  const slate = hexToRgba(MAP_COLORS.slate);
  const red = hexToRgba(MAP_COLORS.red);
  const white: Rgba = [255, 255, 255, 255];

  // Outer barrier board (horizontal rectangle centered vertically)
  const top = Math.round(size * 0.22);
  const bottom = Math.round(size * 0.62);
  const left = Math.round(size * 0.08);
  const right = Math.round(size * 0.92);

  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const isBorder = x <= left + 1 || x >= right - 1 || y <= top + 1 || y >= bottom - 1;
      if (isBorder) {
        setPixel(img, x, y, slate);
      } else {
        const stripe = (x + y) % 8 < 4;
        setPixel(img, x, y, stripe ? red : white);
      }
    }
  }

  // Two vertical legs
  const leg1X = Math.round(size * 0.26);
  const leg2X = Math.round(size * 0.74);
  const legBottom = Math.round(size * 0.88);
  drawLineSegment(img, leg1X, bottom, leg1X, legBottom, 1.5, slate);
  drawLineSegment(img, leg2X, bottom, leg2X, legBottom, 1.5, slate);

  return img;
}

/**
 * Rounded-square sign markers matching specs/design.md §4.1 (24 px @ 2× = 48×48, 6 px radius).
 */
export function createSignBarreeImage(size = 48): RgbaImage {
  const img = createBuffer(size, size);
  drawRoundedRect(img, 2, 12, 6, [255, 255, 255, 255], hexToRgba(MAP_COLORS.red));
  return img;
}

export function createSignDeviationImage(size = 48): RgbaImage {
  const img = createBuffer(size, size);
  const slate = hexToRgba(MAP_COLORS.slate);
  const yellow = hexToRgba(MAP_COLORS.yellow);
  drawRoundedRect(img, 2, 12, 4, yellow, slate);
  // Subtle directional arrow at top
  drawLineSegment(img, size * 0.3, size * 0.3, size * 0.7, size * 0.3, 2, slate);
  drawLineSegment(img, size * 0.56, size * 0.2, size * 0.7, size * 0.3, 2, slate);
  drawLineSegment(img, size * 0.56, size * 0.4, size * 0.7, size * 0.3, 2, slate);
  return img;
}

export function createSignInfoImage(size = 48): RgbaImage {
  const img = createBuffer(size, size);
  const slate = hexToRgba(MAP_COLORS.slate);
  const yellow = hexToRgba(MAP_COLORS.yellow);
  drawRoundedRect(img, 2, 12, 4, yellow, slate);
  // Small "i" indicator at top
  drawLineSegment(img, size * 0.5, size * 0.22, size * 0.5, size * 0.24, 2.2, slate);
  drawLineSegment(img, size * 0.5, size * 0.33, size * 0.5, size * 0.44, 2.0, slate);
  return img;
}

export type MapImageRegistry = {
  hasImage: (name: string) => boolean;
  addImage: (name: string, image: RgbaImage, options?: { pixelRatio?: number }) => void;
};

/**
 * Register all Déviation patterns and sign marker icons on a MapLibre map instance.
 */
export function registerMapPatterns(map: MapImageRegistry): void {
  const entries: [string, RgbaImage, number][] = [
    [PATTERN_NAMES.closureStripes, createClosureStripesImage({ size: 32, period: 16 }), 2],
    [
      PATTERN_NAMES.closureStripesPrint,
      createClosureStripesImage({ size: 32, period: 8, stripeColorHex: "#000000" }),
      2,
    ],
    [PATTERN_NAMES.detourChevron, createDetourChevronImage(24), 2],
    [PATTERN_NAMES.barrierIcon, createBarrierIconImage(28), 2],
    [PATTERN_NAMES.signBarree, createSignBarreeImage(48), 2],
    [PATTERN_NAMES.signDeviation, createSignDeviationImage(48), 2],
    [PATTERN_NAMES.signInfo, createSignInfoImage(48), 2],
  ];

  for (const [name, img, pixelRatio] of entries) {
    if (!map.hasImage(name)) {
      map.addImage(name, img, { pixelRatio });
    }
  }
}
