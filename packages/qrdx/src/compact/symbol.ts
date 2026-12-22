export type CompactQRFormat = "micro-qr" | "rmqr";

/** An encoded Micro QR or rMQR symbol, without its quiet zone. */
export interface CompactQRSymbol {
  format: CompactQRFormat;
  /** "M1" to "M4", or "R7x43" to "R17x139" */
  version: string;
  /** null for M1, which only detects errors */
  errorCorrection: "L" | "M" | "Q" | "H" | null;
  /** The data mask pattern (rMQR has one, 0) */
  mask: number;
  width: number;
  height: number;
  /** `modules[y][x]`: true where the module is dark */
  modules: boolean[][];
}

/** The text can't be encoded with the options given. */
export class CompactQRError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompactQRError";
  }
}

/** Modules still to be placed are null. */
export type Grid = (boolean | null)[][];

export const createGrid = (width: number, height: number): Grid =>
  Array.from({ length: height }, () =>
    new Array<boolean | null>(width).fill(null)
  );

/**
 * Writes the codeword bits into the free modules, two columns at a time from
 * column `right`, bottom to top and back, and masks them.
 */
export function placeData(
  grid: Grid,
  right: number,
  bits: readonly number[],
  mask: (x: number, y: number) => boolean
): boolean[][] {
  const modules = grid.map((row) => row.map((module) => module === true));
  const height = grid.length;
  let next = 0;
  let upward = true;
  for (let column = right; column > 0; column -= 2) {
    for (let step = 0; step < height; step++) {
      const y = upward ? height - 1 - step : step;
      for (const x of [column, column - 1]) {
        if (grid[y][x] === null) {
          modules[y][x] = (bits[next] === 1) !== mask(x, y);
          next++;
        }
      }
    }
    upward = !upward;
  }
  return modules;
}
