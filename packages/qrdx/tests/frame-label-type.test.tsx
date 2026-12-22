// A spec label's `font` and a gradient's `via` color, in SVG, canvas, PDF
// and EPS, and in both validators.
import { describe, expect, test as it } from "vitest";
import { getQRAsEPS } from "../src/eps";
import {
  drawFrameOnCanvas,
  FRAME_FONT_FAMILY,
  FRAME_LABEL_FONTS,
  getFrameLayout,
} from "../src/frame";
import { getQRAsPrintPDFBuffer } from "../src/print";
import type { QRProps } from "../types";
import { type FrameSpec, frameSpecSchema } from "../types/frame-spec";
import { parseFrameSpec } from "../types/frame-spec-parse";
import { PLAIN, recordCanvas, VALUE } from "./support/catalog";
import { renderSvg } from "./support/qr";

const spec = (font?: "sans" | "serif" | "mono"): FrameSpec => ({
  kind: "qrdx.frame",
  version: 1,
  artboard: { width: 100, height: 130 },
  qr: { x: 10, y: 10, size: 80 },
  colors: { frame: "#000000", accent: "#0000ff" },
  shapes: [
    {
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 130,
      fill: {
        gradient: {
          from: "frame",
          via: "#ff0000",
          to: "accent",
          direction: "vertical",
          steps: 3,
        },
      },
    },
  ],
  labels: [
    {
      type: "text",
      id: "title",
      slot: "primary",
      text: "SCAN ME",
      color: "#ffffff",
      box: { x: 5, y: 98, width: 90, height: 24 },
      ...(font && { font }),
    },
  ],
});

const props = (font?: "sans" | "serif" | "mono") =>
  ({
    ...PLAIN,
    value: VALUE,
    frame: { style: "custom", spec: spec(font) },
  }) as QRProps;

const svgOf = (font?: "sans" | "serif" | "mono") => renderSvg(props(font));

const PRINT = { size: 50, unit: "mm" } as const;

describe("a label's font", () => {
  it.each([
    [undefined, FRAME_FONT_FAMILY, "/QRDX-Bold", "/Helvetica"],
    ["sans", FRAME_FONT_FAMILY, "/QRDX-Bold", "/Helvetica"],
    ["serif", FRAME_LABEL_FONTS.serif, "/QRDX-SerifBold", "/Times-Bold"],
    ["mono", FRAME_LABEL_FONTS.mono, "/QRDX-MonoBold", "/Courier-Bold"],
  ] as const)("%s", async (font, stack, epsFont, pdfFont) => {
    const layout = getFrameLayout(300, { style: "custom", spec: spec(font) });
    expect(layout.label?.fontFamily ?? FRAME_FONT_FAMILY).toBe(stack);

    const { ctx, calls } = recordCanvas();
    drawFrameOnCanvas(ctx, layout);
    expect(JSON.stringify(calls)).toContain(JSON.stringify(stack).slice(1, -1));

    const eps = await getQRAsEPS(props(font));
    expect(eps).toContain(`${epsFont} findfont`);
    const pdf = Buffer.from(await getQRAsPrintPDFBuffer(props(font), PRINT));
    expect(pdf.toString("latin1")).toContain(pdfFont);
  });

  it("an EPS without serif or mono text defines neither", async () => {
    const eps = await getQRAsEPS(props());
    expect(eps).not.toContain("Times");
    expect(eps).not.toContain("Courier");
  });

  it("is written into the SVG", () => {
    expect(svgOf("serif")).toContain("Times New Roman");
    expect(svgOf()).not.toContain("Times New Roman");
  });
});

describe("a gradient's middle color", () => {
  it("is what the middle step paints", () => {
    const layout = getFrameLayout(300, { style: "custom", spec: spec() });
    const fills = layout.shapes.map((shape) => shape.fill);
    expect(fills.slice(0, 3)).toEqual(["#550000", "#ff0000", "#5500aa"]);
  });
});

describe("validation", () => {
  it("both validators take the new fields", () => {
    expect(frameSpecSchema.safeParse(spec("mono")).success).toBe(true);
    expect(parseFrameSpec(spec("mono")).success).toBe(true);
  });

  it("both refuse a font that isn't built in", () => {
    const bad = spec() as unknown as { labels: { font: string }[] };
    (bad.labels[0] as { font: string }).font = "Papyrus";
    expect(frameSpecSchema.safeParse(bad).success).toBe(false);
    expect(parseFrameSpec(bad).success).toBe(false);
  });
});
