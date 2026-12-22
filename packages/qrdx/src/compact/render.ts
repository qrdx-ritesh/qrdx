/** biome-ignore-all lint/suspicious/noBitwiseOperators: symbology bit math */
/** biome-ignore-all lint/style/noMagicNumbers: ISO/IEC 18004 and 23941 constants */
// Drawing a Micro QR or rMQR symbol: SVG, PNG, PDF and canvas. These symbols
// take plain square modules only, so none of the QR styling props apply.

import { parseColor, type RGBAColor } from "../utils/parse-color";
import { CompactQRError, type CompactQRSymbol } from "./symbol";

export interface CompactQRRenderOptions {
  /** Size of one module: pixels (SVG, PNG, canvas) or points (PDF). Default 8. */
  moduleSize?: number;
  /**
   * Blank modules round the symbol (default 2, what ISO/IEC 18004 and
   * ISO/IEC 23941 ask for).
   */
  margin?: number;
  /** Module color (default black). */
  fgColor?: string;
  /** Background color, or "transparent" (default white). */
  bgColor?: string;
}

interface Drawing {
  moduleSize: number;
  margin: number;
  /** In modules, margin included */
  columns: number;
  rows: number;
  foreground: RGBAColor;
  background: RGBAColor;
}

const color = (value: string): RGBAColor => {
  const parsed = parseColor(value);
  if (!parsed) {
    throw new CompactQRError(`Unknown color: ${value}`);
  }
  return parsed;
};

function drawing(
  symbol: CompactQRSymbol,
  {
    moduleSize = 8,
    margin = 2,
    fgColor = "#000000",
    bgColor = "#ffffff",
  }: CompactQRRenderOptions
): Drawing {
  if (!(moduleSize > 0 && moduleSize <= 1000)) {
    throw new CompactQRError("moduleSize must be over 0 and at most 1000.");
  }
  if (!(Number.isInteger(margin) && margin >= 0 && margin <= 100)) {
    throw new CompactQRError("margin must be a whole number from 0 to 100.");
  }
  return {
    moduleSize,
    margin,
    columns: symbol.width + margin * 2,
    rows: symbol.height + margin * 2,
    foreground: color(fgColor),
    background: color(bgColor),
  };
}

/** Each horizontal run of dark modules, in modules from the margin's corner. */
function runs(
  symbol: CompactQRSymbol,
  margin: number,
  visit: (x: number, y: number, length: number) => void
): void {
  for (const [y, row] of symbol.modules.entries()) {
    for (let x = 0; x < row.length; x++) {
      let end = x;
      while (row[end]) {
        end++;
      }
      if (end > x) {
        visit(x + margin, y + margin, end - x);
        x = end;
      }
    }
  }
}

const css = ({ r, g, b, a }: RGBAColor): string =>
  a < 1
    ? `rgba(${r},${g},${b},${a})`
    : `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** The symbol as a standalone SVG document. */
export function getCompactQRSVG(
  symbol: CompactQRSymbol,
  options: CompactQRRenderOptions = {}
): string {
  const { moduleSize, margin, columns, rows, foreground, background } = drawing(
    symbol,
    options
  );
  let path = "";
  runs(symbol, margin, (x, y, length) => {
    path += `M${x} ${y}h${length}v1h-${length}z`;
  });
  const back =
    background.a > 0
      ? `<path fill="${css(background)}" d="M0 0h${columns}v${rows}H0z"/>`
      : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${columns * moduleSize}" height="${rows * moduleSize}" viewBox="0 0 ${columns} ${rows}" shape-rendering="crispEdges">${back}<path fill="${css(foreground)}" d="${path}"/></svg>`;
}

/** Draws the symbol on a canvas, at its top left corner. */
export function drawCompactQR(
  context: CanvasRenderingContext2D,
  symbol: CompactQRSymbol,
  options: CompactQRRenderOptions = {}
): void {
  const { moduleSize, margin, columns, rows, foreground, background } = drawing(
    symbol,
    options
  );
  if (background.a > 0) {
    context.fillStyle = css(background);
    context.fillRect(0, 0, columns * moduleSize, rows * moduleSize);
  }
  context.fillStyle = css(foreground);
  runs(symbol, margin, (x, y, length) => {
    context.fillRect(
      x * moduleSize,
      y * moduleSize,
      length * moduleSize,
      moduleSize
    );
  });
}

const CRC_TABLE = /* @__PURE__ */ Array.from({ length: 256 }, (_, n) => {
  let crc = n;
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? 0xed_b8_83_20 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

const uint32 = (value: number): number[] => [
  (value >>> 24) & 255,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];

function chunk(type: string, data: ArrayLike<number>): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  bytes.set(uint32(data.length));
  bytes.set(
    Array.from(type, (letter) => letter.charCodeAt(0)),
    4
  );
  bytes.set(data, 8);
  let crc = 0xff_ff_ff_ff;
  for (let i = 4; i < bytes.length - 4; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  bytes.set(uint32((crc ^ 0xff_ff_ff_ff) >>> 0), bytes.length - 4);
  return bytes;
}

/**
 * A zlib stream of stored (uncompressed) blocks. A one-bit picture is small
 * anyway, and this keeps the PNG synchronous with nothing to load.
 */
function zlibStore(data: Uint8Array): Uint8Array {
  const blocks = Math.ceil(data.length / 0xff_ff);
  const out = new Uint8Array(data.length + blocks * 5 + 6);
  out.set([0x78, 0x01]);
  let offset = 2;
  for (let start = 0; start < data.length; start += 0xff_ff) {
    const block = data.subarray(start, start + 0xff_ff);
    const final = start + 0xff_ff >= data.length ? 1 : 0;
    out.set(
      [
        final,
        block.length & 255,
        block.length >> 8,
        ~block.length & 255,
        (~block.length >> 8) & 255,
      ],
      offset
    );
    out.set(block, offset + 5);
    offset += block.length + 5;
  }
  // Adler-32 of the data.
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65_521;
    b = (b + a) % 65_521;
  }
  out.set(uint32(b * 65_536 + a), offset);
  return out;
}

const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
};

/** The widest or tallest PNG drawn, in pixels. */
const MAX_PNG_SIDE = 8192;

/**
 * The symbol as PNG bytes, in a browser or on a server, with no native
 * rasterizer. `moduleSize` must be a whole number of pixels.
 */
export function getCompactQRPNG(
  symbol: CompactQRSymbol,
  options: CompactQRRenderOptions = {}
): Uint8Array {
  const { moduleSize, margin, columns, rows, foreground, background } = drawing(
    symbol,
    options
  );
  const width = columns * moduleSize;
  const height = rows * moduleSize;
  if (!Number.isInteger(moduleSize) || Math.max(width, height) > MAX_PNG_SIDE) {
    throw new CompactQRError(
      `A PNG needs a whole moduleSize and at most ${MAX_PNG_SIDE} pixels a side.`
    );
  }
  // One bit a pixel over a two-color palette; each line starts with filter 0.
  const stride = Math.ceil(width / 8) + 1;
  const pixels = new Uint8Array(stride * height);
  runs(symbol, margin, (x, y, length) => {
    const line = y * moduleSize * stride;
    for (let px = x * moduleSize; px < (x + length) * moduleSize; px++) {
      pixels[line + 1 + (px >> 3)] |= 0x80 >> (px % 8);
    }
    for (let copy = 1; copy < moduleSize; copy++) {
      pixels.copyWithin(line + copy * stride, line, line + stride);
    }
  });
  const palette = [background, foreground];
  return concat([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", [...uint32(width), ...uint32(height), 1, 3, 0, 0, 0]),
    chunk(
      "PLTE",
      palette.flatMap(({ r, g, b }) => [r, g, b].map(Math.round))
    ),
    chunk(
      "tRNS",
      palette.map(({ a }) => Math.round(a * 255))
    ),
    chunk("IDAT", zlibStore(pixels)),
    chunk("IEND", []),
  ]);
}

const pdfColor = ({ r, g, b }: RGBAColor): string =>
  [r, g, b].map((v) => Number((v / 255).toFixed(4))).join(" ");

/**
 * The symbol as a one-page vector PDF the size of the symbol and its margin,
 * `moduleSize` points a module. Colors are opaque; a transparent background
 * leaves the page unpainted.
 */
export function getCompactQRPDF(
  symbol: CompactQRSymbol,
  options: CompactQRRenderOptions = {}
): Uint8Array {
  const { moduleSize, margin, columns, rows, foreground, background } = drawing(
    symbol,
    options
  );
  const size = (modules: number) => Number((modules * moduleSize).toFixed(4));
  const page = `0 0 ${size(columns)} ${size(rows)}`;
  let content =
    background.a > 0 ? `${pdfColor(background)} rg ${page} re f\n` : "";
  content += `${pdfColor(foreground)} rg\n`;
  runs(symbol, margin, (x, y, length) => {
    // PDF's y axis points up.
    content += `${size(x)} ${size(rows - y - 1)} ${size(length)} ${size(1)} re\n`;
  });
  content += "f\n";
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[${page}]/Resources<<>>/Contents 4 0 R>>`,
    `<</Length ${content.length}>>\nstream\n${content}endstream`,
  ];
  // All ASCII, so string lengths are byte offsets.
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (letter) => letter.charCodeAt(0));
}
