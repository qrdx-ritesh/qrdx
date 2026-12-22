/** biome-ignore-all lint/suspicious/noBitwiseOperators: symbology bit math */
/** biome-ignore-all lint/style/noMagicNumbers: ISO/IEC 18004 and 23941 constants */
// Micro QR (ISO/IEC 18004), versions M1 (11×11) to M4 (17×17).

import {
  bchCode,
  dataBitstream,
  errorCodewords,
  type ModeHeader,
  segment,
  toChars,
  toCodewords,
} from "./bits";
import {
  CompactQRError,
  type CompactQRSymbol,
  createGrid,
  type Grid,
  placeData,
} from "./symbol";

export type MicroQRVersion = "M1" | "M2" | "M3" | "M4";
export type MicroQRErrorCorrection = "L" | "M" | "Q";

export interface MicroQROptions {
  /**
   * The lowest level to draw at. L recovers about 7% of the symbol, M 15%, Q
   * 25% (M4 only). M1 only detects errors, so it is used only when no level
   * is asked for.
   */
  errorCorrection?: MicroQRErrorCorrection;
  /** A fixed version; by default the smallest the text fits. */
  version?: MicroQRVersion;
  /** A fixed data mask (0 to 3); by default the one ISO/IEC 18004 scores best. */
  mask?: 0 | 1 | 2 | 3;
  /** Raise the level while the text still fits the version (default true). */
  boostErrorCorrection?: boolean;
}

const LEVELS = ["L", "M", "Q"] as const;

interface Level {
  level: MicroQRErrorCorrection | null;
  /** Data bits, error correction codewords and the format's symbol number */
  dataBits: number;
  ec: number;
  symbol: number;
}

const VERSIONS: readonly {
  version: MicroQRVersion;
  header: ModeHeader;
  levels: readonly Level[];
}[] = (
  [
    ["M1", [3, -1, -1], [[null, 20, 2, 0]]],
    [
      "M2",
      [4, 3, -1],
      [
        ["L", 40, 5, 1],
        ["M", 32, 6, 2],
      ],
    ],
    [
      "M3",
      [5, 4, 4],
      [
        ["L", 84, 6, 3],
        ["M", 68, 8, 4],
      ],
    ],
    [
      "M4",
      [6, 5, 5],
      [
        ["L", 128, 8, 5],
        ["M", 112, 10, 6],
        ["Q", 80, 14, 7],
      ],
    ],
  ] as const
).map(([version, count, levels], index) => ({
  version,
  header: { count, indicators: [0, 1, 2], indicatorBits: index },
  levels: levels.map(([level, dataBits, ec, symbol]) => ({
    level,
    dataBits,
    ec,
    symbol,
  })),
}));

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (_x, y) => y % 2 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Finder, separator, timing patterns, and the format modules as light. */
function functionPatterns(size: number): Grid {
  const grid = createGrid(size, size);
  for (let i = 8; i < size; i++) {
    grid[0][i] = i % 2 === 0;
    grid[i][0] = i % 2 === 0;
  }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      grid[y][x] = ring !== 2 && ring !== 4;
    }
  }
  for (let i = 1; i <= 8; i++) {
    grid[8][i] = false;
    grid[i][8] = false;
  }
  return grid;
}

/** The mask score: dark modules along the right and bottom edges. */
function score(modules: boolean[][]): number {
  const size = modules.length;
  let right = 0;
  let bottom = 0;
  for (let i = 1; i < size; i++) {
    right += modules[i][size - 1] ? 1 : 0;
    bottom += modules[size - 1][i] ? 1 : 0;
  }
  return Math.min(right, bottom) * 16 + Math.max(right, bottom);
}

/** The 15 format bits, BCH(15,5), around the finder. */
function drawFormat(modules: boolean[][], data: number): void {
  const format = bchCode(data, 10, 0x5_37) ^ 0x44_45;
  for (let i = 0; i < 8; i++) {
    modules[i + 1][8] = ((format >>> i) & 1) === 1;
    modules[8][i + 1] = ((format >>> (14 - i)) & 1) === 1;
  }
}

/**
 * Encodes `text` as a Micro QR symbol: digits, the alphanumeric set (0-9,
 * A-Z, space and $%*+-./:) or UTF-8 bytes, mixed as takes the fewest bits.
 * M4 holds at most 35 digits, 21 alphanumeric characters or 15 bytes. Throws
 * a `CompactQRError` when the text doesn't fit.
 */
export function encodeMicroQR(
  text: string,
  options: MicroQROptions = {}
): CompactQRSymbol {
  const {
    errorCorrection,
    version,
    mask,
    boostErrorCorrection = true,
  } = options;
  if (!text) {
    throw new CompactQRError("There is no text to encode.");
  }
  if (errorCorrection && LEVELS.indexOf(errorCorrection) === -1) {
    throw new CompactQRError(
      "Micro QR's error correction levels are L, M and Q."
    );
  }
  if (version && !VERSIONS.some((spec) => spec.version === version)) {
    throw new CompactQRError("Micro QR's versions are M1, M2, M3 and M4.");
  }
  if (mask !== undefined && !MASKS[mask]) {
    throw new CompactQRError("Micro QR's masks are 0 to 3.");
  }
  // 35 digits are the most any version holds.
  const chars = text.length <= 70 ? toChars(text) : null;
  const minimum = errorCorrection ? LEVELS.indexOf(errorCorrection) : -1;
  for (const [index, spec] of VERSIONS.entries()) {
    if (!chars || (version && spec.version !== version)) {
      continue;
    }
    const encoded = segment(chars, spec.header);
    if (!encoded) {
      continue;
    }
    const fits = spec.levels.filter(
      ({ level, dataBits }) =>
        encoded.bits <= dataBits &&
        (level ? LEVELS.indexOf(level) : -1) >= minimum
    );
    const chosen = fits[boostErrorCorrection ? fits.length - 1 : 0];
    if (!chosen) {
      continue;
    }
    const bits = dataBitstream(
      chars,
      encoded.segments,
      spec.header,
      index * 2 + 3,
      chosen.dataBits
    );
    for (const word of errorCodewords(toCodewords(bits), chosen.ec)) {
      for (let i = 7; i >= 0; i--) {
        bits.push((word >>> i) & 1);
      }
    }
    const size = index * 2 + 11;
    const grid = functionPatterns(size);
    let best: { mask: number; modules: boolean[][] } | null = null;
    for (const [candidate, pattern] of MASKS.entries()) {
      if (mask !== undefined && candidate !== mask) {
        continue;
      }
      const modules = placeData(grid, size - 1, bits, pattern);
      if (!best || score(modules) > score(best.modules)) {
        best = { mask: candidate, modules };
      }
    }
    const { modules, mask: used } = best as NonNullable<typeof best>;
    drawFormat(modules, (chosen.symbol << 2) | used);
    return {
      format: "micro-qr",
      version: spec.version,
      errorCorrection: chosen.level,
      mask: used,
      width: size,
      height: size,
      modules,
    };
  }
  throw new CompactQRError(
    `The text doesn't fit ${version ? `a Micro QR ${version}` : "a Micro QR symbol"}${errorCorrection ? ` at level ${errorCorrection}` : ""}.`
  );
}
