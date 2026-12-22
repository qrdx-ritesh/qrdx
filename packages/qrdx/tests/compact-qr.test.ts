/** biome-ignore-all lint/suspicious/noBitwiseOperators: symbology bit math */
/** biome-ignore-all lint/style/noMagicNumbers: ISO/IEC 18004 and 23941 constants */
// Micro QR (ISO/IEC 18004) and rMQR (ISO/IEC 23941), checked three ways: the
// standard's worked example, module for module against bwip-js, and read back
// by ZXing from the PNG.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import bwipjs from "bwip-js/node";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import {
  CompactQRError,
  type CompactQRSymbol,
  drawCompactQR,
  encodeMicroQR,
  encodeRMQR,
  getCompactQRPDF,
  getCompactQRPNG,
  getCompactQRSVG,
  type MicroQROptions,
  RMQR_VERSIONS,
} from "../src/compact";
import {
  dataBitstream,
  errorCodewords,
  segment,
  toChars,
  toCodewords,
} from "../src/compact/bits";
import * as core from "../src/core";

const ROWS = /^M|h|v|z/;

beforeAll(async () => {
  const require = createRequire(import.meta.url);
  const wasm = readFileSync(
    require.resolve("zxing-wasm/reader/zxing_reader.wasm")
  );
  await prepareZXingModule({
    overrides: { wasmBinary: wasm.buffer as ArrayBuffer },
    fireImmediately: true,
  });
});

const rows = (symbol: CompactQRSymbol): string[] =>
  symbol.modules.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));

/** The same symbol as bwip-js draws it. */
function reference(options: Record<string, unknown>): string[] {
  const [drawn] = (
    bwipjs as unknown as {
      raw: (o: object) => { pixs: number[]; pixx: number; pixy: number }[];
    }
  ).raw({ fixedeclevel: true, suppresskanjimode: true, ...options });
  return Array.from({ length: drawn.pixy }, (_, y) =>
    drawn.pixs.slice(y * drawn.pixx, (y + 1) * drawn.pixx).join("")
  );
}

async function read(symbol: CompactQRSymbol): Promise<string | undefined> {
  const png = getCompactQRPNG(symbol, { moduleSize: 6 });
  const [result] = await readBarcodes(new Blob([png as BlobPart]), {
    formats: [symbol.format === "rmqr" ? "RMQRCode" : "MicroQRCode"],
    tryHarder: true,
  });
  return result?.isValid ? result.text : undefined;
}

const repeat = (alphabet: string, length: number): string =>
  Array.from({ length }, (_, i) => alphabet[(i * 7) % alphabet.length]).join(
    ""
  );

/** One alphabet per mode, so segmentation cannot differ. */
const ALPHA = "ABCDEF GHJKLMNP$%*+-./:QRSTUVWXYZ";
const BYTES = "abcdefghijklmnopqrstuvwxyz";

describe("Micro QR", () => {
  it("encodes ISO/IEC 18004's example, 01234567 in M2-L", () => {
    const chars = toChars("01234567");
    const header = {
      count: [4, 3, -1],
      indicators: [0, 1, 2],
      indicatorBits: 1,
    } as const;
    const encoded = segment(chars, header);
    const data = toCodewords(
      dataBitstream(chars, encoded?.segments ?? [], header, 5, 40)
    );
    expect(data).toEqual([0x40, 0x18, 0xac, 0xc3, 0x00]);
    expect(errorCodewords(data, 5)).toEqual([0x86, 0x0d, 0x22, 0xae, 0x30]);
  });

  const levels = [
    ["M1", undefined, [5]],
    ["M2", "L", [10, 6]],
    ["M2", "M", [8, 5]],
    ["M3", "L", [23, 14, 9]],
    ["M3", "M", [18, 11, 7]],
    ["M4", "L", [35, 21, 15]],
    ["M4", "M", [30, 18, 13]],
    ["M4", "Q", [21, 13, 9]],
  ] as const;

  it.each(levels)(
    "matches bwip-js at %s %s, full and nearly empty, in every mode",
    (version, errorCorrection, capacities) => {
      for (const [mode, capacity] of capacities.entries()) {
        const alphabet = ["0123456789", ALPHA, BYTES][mode];
        for (const length of [1, capacity]) {
          const text = repeat(alphabet, length);
          const symbol = encodeMicroQR(text, {
            version,
            errorCorrection,
            boostErrorCorrection: false,
          });
          expect(rows(symbol), text).toEqual(
            reference({
              bcid: "microqrcode",
              text,
              version,
              eclevel: errorCorrection ?? "L",
            })
          );
        }
        expect(() =>
          encodeMicroQR(repeat(alphabet, capacity + 1), {
            version,
            errorCorrection,
          })
        ).toThrow(CompactQRError);
      }
    }
  );

  it("picks the smallest version and raises the level while it fits", () => {
    expect(encodeMicroQR("12345")).toMatchObject({
      version: "M1",
      errorCorrection: null,
      width: 11,
      height: 11,
    });
    expect(encodeMicroQR("12345", { errorCorrection: "L" })).toMatchObject({
      version: "M2",
      errorCorrection: "M",
    });
    expect(
      encodeMicroQR("12345", {
        errorCorrection: "L",
        boostErrorCorrection: false,
      }).errorCorrection
    ).toBe("L");
    expect(encodeMicroQR("AB").version).toBe("M2");
    expect(encodeMicroQR("ab").version).toBe("M3");
    expect(encodeMicroQR(repeat("0123456789", 35)).version).toBe("M4");
  });

  it("mixes modes when that takes fewer bits", async () => {
    // 20 characters, over M4's 15 bytes, but it fits in two segments.
    const text = "ab123456789012345678";
    const symbol = encodeMicroQR(text);
    expect(symbol.version).toBe("M4");
    expect(await read(symbol)).toBe(text);
  });

  it.each([
    "01234567",
    "12345678901234567890123456789012345",
    "QRDX.DEV/A1",
    "Hello, QRdx!",
    "héllo €5",
  ])("is read back by ZXing: %s", async (text) => {
    expect(await read(encodeMicroQR(text))).toBe(text);
  });

  it("draws each mask as bwip-js would read it back", async () => {
    const seen = new Set<string>();
    for (const mask of [0, 1, 2, 3] as const) {
      const symbol = encodeMicroQR("QRDX 2026", { mask });
      expect(symbol.mask).toBe(mask);
      seen.add(rows(symbol).join());
      expect(await read(symbol)).toBe("QRDX 2026");
    }
    expect(seen.size).toBe(4);
  });

  it.each([
    ["", {}],
    ["abcdefghijklmnop", {}],
    ["a", { version: "M2" }],
    ["1".repeat(36), {}],
    ["1".repeat(100_000), {}],
    ["1", { errorCorrection: "H" }],
    ["1", { version: "M5" }],
    ["1", { mask: 4 }],
    ["1", { version: "M1", errorCorrection: "L" }],
  ] as [string, MicroQROptions][])("refuses %s %o", (text, options) => {
    expect(() => encodeMicroQR(text, options)).toThrow(CompactQRError);
  });
});

describe("rMQR", () => {
  it("has the 32 versions", () => {
    expect(RMQR_VERSIONS).toHaveLength(32);
  });

  it.each(RMQR_VERSIONS)(
    "matches bwip-js at %s, both levels, in every mode",
    (version) => {
      const [height, width] = version.slice(1).split("x").map(Number);
      for (const errorCorrection of ["M", "H"] as const) {
        for (const alphabet of ["0123456789", ALPHA, BYTES]) {
          // The longest text of this alphabet the version holds.
          let text = "";
          for (let length = 1; length <= 361; length++) {
            const next = repeat(alphabet, length);
            try {
              encodeRMQR(next, { version, errorCorrection });
            } catch {
              break;
            }
            text = next;
          }
          for (const value of [text, text.slice(0, 1)]) {
            const symbol = encodeRMQR(value, {
              version,
              errorCorrection,
              boostErrorCorrection: false,
            });
            expect(symbol).toMatchObject({ width, height, errorCorrection });
            expect(rows(symbol), value).toEqual(
              reference({
                bcid: "rectangularmicroqrcode",
                text: value,
                version,
                eclevel: errorCorrection,
              })
            );
          }
          // bwip-js agrees that nothing longer fits.
          expect(() =>
            reference({
              bcid: "rectangularmicroqrcode",
              text: repeat(alphabet, text.length + 1),
              version,
              eclevel: errorCorrection,
            })
          ).toThrow();
        }
      }
    }
  );

  it.each(RMQR_VERSIONS)("is read back by ZXing at %s", async (version) => {
    for (const errorCorrection of ["M", "H"] as const) {
      const text = "QRDX-42";
      let symbol: CompactQRSymbol;
      try {
        symbol = encodeRMQR(text, { version, errorCorrection });
      } catch {
        // R7x43 at H holds less.
        symbol = encodeRMQR("QRD", { version, errorCorrection });
      }
      expect(await read(symbol)).toMatch(/^QRD/);
    }
  });

  it.each([
    "https://qrdx.dev/?a=1",
    "LOT 2026-12 / 000123456789012345",
    "héllo wörld €",
  ])("round-trips mixed text: %s", async (text) => {
    expect(await read(encodeRMQR(text))).toBe(text);
    expect(await read(encodeRMQR(text, { errorCorrection: "H" }))).toBe(text);
  });

  it("picks a version by area, width or height", () => {
    const text = "123456789012";
    expect(encodeRMQR(text).version).toBe("R11x27");
    expect(encodeRMQR(text, { prefer: "width" }).width).toBe(27);
    expect(encodeRMQR(text, { prefer: "height" }).height).toBe(7);
  });

  it("holds its largest sizes and no more", () => {
    expect(encodeRMQR("1".repeat(361)).version).toBe("R17x139");
    expect(() => encodeRMQR("1".repeat(362))).toThrow(CompactQRError);
    expect(() => encodeRMQR("a".repeat(151))).toThrow(CompactQRError);
    expect(() => encodeRMQR("")).toThrow(CompactQRError);
    expect(() => encodeRMQR("1", { version: "R8x8" as never })).toThrow(
      CompactQRError
    );
    expect(() => encodeRMQR("1", { errorCorrection: "L" as never })).toThrow(
      CompactQRError
    );
  });
});

describe("drawing", () => {
  const symbol = encodeRMQR("QRDX");

  it("writes an SVG with the quiet zone", () => {
    const svg = getCompactQRSVG(symbol, { moduleSize: 4, margin: 3 });
    expect(svg).toContain(
      `width="${(symbol.width + 6) * 4}" height="${(symbol.height + 6) * 4}"`
    );
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
    expect(svg).toMatch(ROWS);
    expect(
      getCompactQRSVG(symbol, { bgColor: "transparent" }).match(/<path/g)
    ).toHaveLength(1);
  });

  it("draws the same modules into the PNG and the canvas", async () => {
    const options = {
      moduleSize: 3,
      margin: 1,
      fgColor: "#102030",
      bgColor: "transparent",
    };
    const { data, info } = await sharp(getCompactQRPNG(symbol, options))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(info.width).toBe((symbol.width + 2) * 3);
    const painted = new Set<string>();
    drawCompactQR(
      {
        fillRect: (x: number, y: number, w: number, h: number) => {
          for (let dx = x; dx < x + w; dx++) {
            for (let dy = y; dy < y + h; dy++) {
              painted.add(`${dx},${dy}`);
            }
          }
        },
      } as CanvasRenderingContext2D,
      symbol,
      options
    );
    const opaque = new Set<string>();
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * 4 + 3]) {
          opaque.add(`${x},${y}`);
        }
      }
    }
    expect(opaque).toEqual(painted);
  });

  it("writes a PDF whose cross-reference offsets point at its objects", () => {
    const pdf = Buffer.from(getCompactQRPDF(symbol)).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    const start = Number(pdf.split("startxref\n")[1].split("\n")[0]);
    expect(pdf.slice(start, start + 4)).toBe("xref");
    const offsets = [...pdf.matchAll(/(\d{10}) 00000 n/g)].map((m) =>
      Number(m[1])
    );
    for (const [i, offset] of offsets.entries()) {
      expect(pdf.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true);
    }
    expect(pdf).toContain(
      `/MediaBox[0 0 ${(symbol.width + 4) * 8} ${(symbol.height + 4) * 8}]`
    );
  });

  it.each([
    { moduleSize: 0 },
    { margin: -1 },
    { margin: 1.5 },
    { fgColor: '"/><script>' },
  ])("refuses %o", (options) => {
    expect(() => getCompactQRSVG(symbol, options)).toThrow(CompactQRError);
  });

  it("writes PNGs larger than one deflate block", async () => {
    const png = getCompactQRPNG(encodeRMQR("1".repeat(361)), {
      moduleSize: 40,
    });
    expect(png.length).toBeGreaterThan(65_535);
    const { info } = await sharp(png).raw().toBuffer({
      resolveWithObject: true,
    });
    expect([info.width, info.height]).toEqual([143 * 40, 21 * 40]);
  });

  it("refuses PNGs it can't draw", () => {
    expect(() => getCompactQRPNG(symbol, { moduleSize: 1.5 })).toThrow(
      CompactQRError
    );
    expect(() => getCompactQRPNG(symbol, { moduleSize: 1000 })).toThrow(
      CompactQRError
    );
  });

  it("is exported from qrdx/core", () => {
    expect(core.encodeMicroQR).toBe(encodeMicroQR);
    expect(core.encodeRMQR).toBe(encodeRMQR);
    expect(core.getCompactQRPNG).toBe(getCompactQRPNG);
  });
});
