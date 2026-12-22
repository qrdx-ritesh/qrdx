/** biome-ignore-all lint/suspicious/noBitwiseOperators: symbology bit math */
/** biome-ignore-all lint/style/noMagicNumbers: ISO/IEC 18004 and 23941 constants */
// rMQR, Rectangular Micro QR (ISO/IEC 23941): 32 versions from R7x43 to
// R17x139.

import {
  bchCode,
  dataBitstream,
  errorCodewords,
  type ModeHeader,
  segment,
  toChars,
  toCodewords,
} from "./bits";
import { RMQR_VERSION_ROWS } from "./rmqr-versions";
import {
  CompactQRError,
  type CompactQRSymbol,
  createGrid,
  type Grid,
  placeData,
} from "./symbol";

export type RMQRVersion = (typeof RMQR_VERSION_ROWS)[number][0];
export type RMQRErrorCorrection = "M" | "H";

export interface RMQROptions {
  /** The lowest level to draw at: M (about 15%, the default) or H (30%). */
  errorCorrection?: RMQRErrorCorrection;
  /** A fixed version; by default the one `prefer` picks. */
  version?: RMQRVersion;
  /**
   * Which of the versions the text fits: the one with the smallest "area"
   * (the default), the narrowest ("width") or the flattest ("height").
   */
  prefer?: "area" | "width" | "height";
  /** Raise M to H while the text still fits the version (default true). */
  boostErrorCorrection?: boolean;
}

/** Every rMQR version, in version-indicator order. */
export const RMQR_VERSIONS: readonly RMQRVersion[] = RMQR_VERSION_ROWS.map(
  (row) => row[0]
);

/** Columns the vertical timing patterns run down, for each width. */
const ALIGNMENT_COLUMNS: Record<number, readonly number[]> = {
  27: [],
  43: [21],
  59: [19, 39],
  77: [25, 51],
  99: [23, 49, 75],
  139: [27, 55, 83, 111],
};

/** Where the 18 format bits go, beside the finder and the corner pattern. */
const formatModules = (width: number, height: number) =>
  Array.from({ length: 18 }, (_, i) => {
    const column = Math.floor(i / 5);
    const row = i % 5;
    return {
      finder: i < 15 ? [8 + column, 1 + row] : [11, i - 14],
      corner:
        i < 15
          ? [width - 8 + column, height - 6 + row]
          : [width - 20 + i, height - 6],
    };
  });

/**
 * Everything but the data: timing patterns round the edge and down the
 * alignment columns, the finder, the two corner patterns, the finder
 * sub-pattern and the alignment patterns. Format modules are left light.
 */
function functionPatterns(width: number, height: number): Grid {
  const grid = createGrid(width, height);
  const set = (x: number, y: number, dark: boolean) => {
    if (y >= 0 && y < height) {
      grid[y][x] = dark;
    }
  };
  for (let x = 0; x < width; x++) {
    set(x, 0, x % 2 === 0);
    set(x, height - 1, x % 2 === 0);
  }
  for (let y = 0; y < height; y++) {
    for (const x of [0, width - 1, ...ALIGNMENT_COLUMNS[width]]) {
      set(x, y, y % 2 === 0);
    }
  }
  // Top right and bottom left corners; the finder's separator overrides the
  // bottom left one where they meet (R9).
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [0, 2],
    [1, 1],
  ]) {
    const dark = !(x === 1 && y === 1);
    set(width - 1 - x, y, dark);
    set(x, height - 1 - y, dark);
  }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      set(x, y, ring !== 2 && ring !== 4);
    }
  }
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      set(
        width - 5 + x,
        height - 5 + y,
        Math.max(Math.abs(x - 2), Math.abs(y - 2)) !== 1
      );
    }
  }
  for (const column of ALIGNMENT_COLUMNS[width]) {
    for (let y = 0; y < 3; y++) {
      for (let x = -1; x <= 1; x++) {
        const dark = !(x === 0 && y === 1);
        set(column + x, y, dark);
        set(column + x, height - 3 + y, dark);
      }
    }
  }
  for (const { finder, corner } of formatModules(width, height)) {
    set(finder[0], finder[1], false);
    set(corner[0], corner[1], false);
  }
  return grid;
}

const mask = (x: number, y: number): boolean =>
  (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;

/** The rows in the order `prefer` tries them. */
const inOrder = (prefer: NonNullable<RMQROptions["prefer"]>) =>
  RMQR_VERSION_ROWS.map((row, indicator) => ({ row, indicator })).sort(
    ({ row: [, h1, w1] }, { row: [, h2, w2] }) => {
      if (prefer === "height") {
        return h1 - h2 || w1 - w2;
      }
      if (prefer === "width") {
        return w1 - w2 || h1 - h2;
      }
      return h1 * w1 - h2 * w2 || h1 - h2;
    }
  );

/**
 * Encodes `text` as an rMQR symbol: digits, the alphanumeric set (0-9, A-Z,
 * space and $%*+-./:) or UTF-8 bytes, mixed as takes the fewest bits. The
 * largest version holds 361 digits, 219 alphanumeric characters or 150 bytes
 * at level M. Throws a `CompactQRError` when the text doesn't fit.
 */
export function encodeRMQR(
  text: string,
  options: RMQROptions = {}
): CompactQRSymbol {
  const {
    errorCorrection = "M",
    version,
    prefer = "area",
    boostErrorCorrection = true,
  } = options;
  if (!text) {
    throw new CompactQRError("There is no text to encode.");
  }
  if (errorCorrection !== "M" && errorCorrection !== "H") {
    throw new CompactQRError("rMQR's error correction levels are M and H.");
  }
  if (version && RMQR_VERSIONS.indexOf(version) === -1) {
    throw new CompactQRError("rMQR's versions are R7x43 to R17x139.");
  }
  // 361 digits are the most any version holds.
  const chars = text.length <= 722 ? toChars(text) : null;
  for (const { row, indicator } of chars ? inOrder(prefer) : []) {
    const [name, height, width, codewords, count, m, h] = row;
    if (!chars || (version && name !== version)) {
      continue;
    }
    const header: ModeHeader = {
      count,
      indicators: [1, 2, 3],
      indicatorBits: 3,
    };
    const encoded = segment(chars, header);
    if (!encoded) {
      continue;
    }
    const fits = (["M", "H"] as const).filter((level) => {
      const [ec] = level === "M" ? m : h;
      return (
        (errorCorrection === "M" || level === "H") &&
        encoded.bits <= (codewords - ec) * 8
      );
    });
    const level = fits[boostErrorCorrection ? fits.length - 1 : 0];
    if (!level) {
      continue;
    }
    const [ec, short, long] = level === "M" ? m : h;
    const data = toCodewords(
      dataBitstream(chars, encoded.segments, header, 3, (codewords - ec) * 8)
    );
    const blocks = short + long;
    const shortLength = Math.floor(data.length / blocks);
    let offset = 0;
    const dataBlocks = Array.from({ length: blocks }, (_, i) => {
      const length = shortLength + (i < short ? 0 : 1);
      const block = data.slice(offset, offset + length);
      offset += length;
      return block;
    });
    const ecBlocks = dataBlocks.map((block) =>
      errorCodewords(block, ec / blocks)
    );
    const words: number[] = [];
    for (const group of [dataBlocks, ecBlocks]) {
      const longest = Math.max(...group.map((block) => block.length));
      for (let i = 0; i < longest; i++) {
        for (const block of group) {
          if (i < block.length) {
            words.push(block[i]);
          }
        }
      }
    }
    const bits: number[] = [];
    for (const word of words) {
      for (let i = 7; i >= 0; i--) {
        bits.push((word >>> i) & 1);
      }
    }
    // The rightmost column is timing all the way down.
    const modules = placeData(
      functionPatterns(width, height),
      width - 2,
      bits,
      mask
    );
    // Level and version indicator, BCH(18,6), with a mask for each copy.
    const format = bchCode((level === "H" ? 32 : 0) | indicator, 12, 0x1f_25);
    for (const [i, { finder, corner }] of formatModules(
      width,
      height
    ).entries()) {
      modules[finder[1]][finder[0]] = (((format ^ 0x1_fa_b2) >>> i) & 1) === 1;
      modules[corner[1]][corner[0]] = (((format ^ 0x2_0a_7b) >>> i) & 1) === 1;
    }
    return {
      format: "rmqr",
      version: name,
      errorCorrection: level,
      mask: 0,
      width,
      height,
      modules,
    };
  }
  throw new CompactQRError(
    `The text doesn't fit ${version ? `an rMQR ${version}` : "an rMQR symbol"} at level ${errorCorrection}.`
  );
}
