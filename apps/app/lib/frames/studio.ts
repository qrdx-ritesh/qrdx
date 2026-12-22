/** biome-ignore-all lint/style/noMagicNumbers: frame geometry */
// The Frame Studio's designs as frame specs (qrdx.frame v1): the layouts it
// offers, and moving the code's area on uploaded artwork. Pure: the engine
// validates and draws every spec, so a design is the same in the editor,
// <QRCode frame>, the image API and MCP.
import { resolveFrameSpec } from "qrdx";
import {
  FRAME_SPEC_LIMITS,
  FRAME_TEXT_MAX_LENGTH,
  type FrameSpec,
  type FrameSpecIcon,
  type FrameSpecLabel,
  type FrameSpecPaint,
  type FrameSpecShape,
  sanitizeFrameText,
} from "qrdx/types";

export const STUDIO_SHAPES = [
  "rounded",
  "badge",
  "ticket",
  "bubble",
  "phone",
] as const;
export type StudioShape = (typeof STUDIO_SHAPES)[number];

export const STUDIO_FONTS = ["sans", "serif", "mono"] as const;
export type StudioFont = (typeof STUDIO_FONTS)[number];

export interface StudioDesign {
  shape: StudioShape;
  textPosition: "top" | "bottom";
  text: string;
  /** A smaller second line; empty leaves it out */
  secondaryText: string;
  font: StudioFont;
  weight: "bold" | "regular";
  icon: FrameSpecIcon | null;
  /** "#rrggbb" */
  frameColor: string;
  textColor: string;
  /** "solid", or a gradient from the frame color to `endColor` */
  fill: "solid" | "vertical" | "horizontal";
  endColor: string;
  /** A third color in the middle of the gradient */
  middleColor: string | null;
}

export const DEFAULT_STUDIO_DESIGN: StudioDesign = {
  shape: "rounded",
  textPosition: "bottom",
  text: "SCAN ME",
  secondaryText: "",
  font: "sans",
  weight: "bold",
  icon: null,
  frameColor: "#111111",
  textColor: "#ffffff",
  fill: "solid",
  endColor: "#4338ca",
  middleColor: null,
};

// Every layout is 1000 units wide with a 760-unit code, 40 units of light
// space around it (over the engine's 4% minimum)
const WIDTH = 1000;
const CODE = 760;
const PADDING = 40;
const CODE_X = (WIDTH - CODE) / 2;

interface Band {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Layout {
  height: number;
  qrY: number;
  /** Where the call to action goes */
  band: Band;
  shapes: FrameSpecShape[];
}

const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: FrameSpecPaint,
): FrameSpecShape => ({ type: "rect", x, y, width, height, radius, fill });

/** A ticket's outline: round corners and a notch in each side at `at`. */
function ticketPath(height: number, at: number): string {
  const corner = 40;
  const notch = 45;
  const right = WIDTH - corner;
  const bottom = height - corner;
  return (
    `M${corner} 0H${right}A${corner} ${corner} 0 0 1 ${WIDTH} ${corner}` +
    `V${at - notch}A${notch} ${notch} 0 0 0 ${WIDTH} ${at + notch}` +
    `V${bottom}A${corner} ${corner} 0 0 1 ${right} ${height}H${corner}` +
    `A${corner} ${corner} 0 0 1 0 ${bottom}V${at + notch}` +
    `A${notch} ${notch} 0 0 0 0 ${at - notch}V${corner}` +
    `A${corner} ${corner} 0 0 1 ${corner} 0Z`
  );
}

function layoutOf(
  shape: StudioShape,
  top: boolean,
  paint: FrameSpecPaint,
): Layout {
  switch (shape) {
    case "badge": {
      const card = top ? 240 : 0;
      const pill = top ? 0 : 990;
      return {
        height: 1180,
        qrY: card + 90,
        band: { x: 80, y: pill + 20, width: 840, height: 150 },
        shapes: [
          rect(0, card, WIDTH, 940, 80, paint),
          rect(40, pill, 920, 190, 95, paint),
        ],
      };
    }
    case "ticket": {
      const height = 1180;
      const at = top ? 250 : 930;
      return {
        height,
        qrY: top ? 320 : 100,
        band: { x: 80, y: top ? 40 : 960, width: 840, height: 170 },
        shapes: [
          { type: "path", d: ticketPath(height, at), fill: paint },
          {
            type: "line",
            x1: 80,
            y1: at,
            x2: 920,
            y2: at,
            width: 8,
            dash: [30, 20],
            fill: "background",
          },
        ],
      };
    }
    case "bubble": {
      const card = top ? 280 : 0;
      const bubble = top ? 0 : 960;
      return {
        height: 1180,
        qrY: card + 70,
        band: { x: 80, y: bubble + 25, width: 840, height: 170 },
        shapes: [
          rect(0, card, WIDTH, 900, 80, paint),
          rect(0, bubble, WIDTH, 220, 60, paint),
          {
            type: "polygon",
            points: top
              ? [
                  [440, 219],
                  [500, 268],
                  [560, 219],
                ]
              : [
                  [440, 961],
                  [500, 912],
                  [560, 961],
                ],
            fill: paint,
          },
        ],
      };
    }
    case "phone": {
      const button = top ? 180 : 1340;
      return {
        height: 1700,
        qrY: top ? 500 : 420,
        band: { x: 140, y: button + 20, width: 720, height: 150 },
        shapes: [
          rect(0, 0, WIDTH, 1700, 140, paint),
          rect(40, 40, 920, 1620, 100, "background"),
          rect(360, 70, 280, 55, 27, paint),
          rect(100, button, 800, 190, 95, paint),
          rect(350, 1610, 300, 16, 8, paint),
        ],
      };
    }
    default: {
      return {
        height: 1180,
        qrY: top ? 320 : 100,
        band: { x: 80, y: top ? 50 : 940, width: 840, height: 190 },
        shapes: [rect(0, 0, WIDTH, 1180, 80, paint)],
      };
    }
  }
}

const clean = (text: string) => sanitizeFrameText(text, FRAME_TEXT_MAX_LENGTH);

/** The call to action in its band: the icon, then one or two lines. */
function callToAction(design: StudioDesign, band: Band) {
  const shapes: FrameSpecShape[] = [];
  let { x, width } = band;
  if (design.icon) {
    const size = Math.round(band.height * 0.55);
    shapes.push({
      type: "icon",
      icon: design.icon,
      x,
      y: band.y + Math.round((band.height - size) / 2),
      size,
      fill: "text",
    });
    x += size + 30;
    width -= size + 30;
  }
  const secondary = clean(design.secondaryText);
  const first = secondary ? Math.round(band.height * 0.62) : band.height;
  const type = {
    type: "text",
    color: "text",
    maxLength: FRAME_TEXT_MAX_LENGTH,
    ...(design.font !== "sans" && { font: design.font }),
    ...(design.weight === "regular" && { weight: design.weight }),
  } as const;
  const labels: FrameSpecLabel[] = [
    {
      ...type,
      id: "title",
      slot: "primary",
      text: clean(design.text),
      box: { x, y: band.y, width, height: first },
    },
  ];
  if (secondary) {
    labels.push({
      ...type,
      id: "subtitle",
      slot: "secondary",
      text: secondary,
      box: { x, y: band.y + first, width, height: band.height - first },
    });
  }
  return { shapes, labels };
}

/** The design as a frame spec, validated by the engine. */
export function buildStudioSpec(design: StudioDesign): FrameSpec {
  const gradient = design.fill !== "solid";
  const paint: FrameSpecPaint =
    design.fill === "solid"
      ? "frame"
      : {
          gradient: {
            from: "frame",
            ...(design.middleColor && { via: design.middleColor }),
            to: "accent",
            direction: design.fill,
          },
        };
  const layout = layoutOf(design.shape, design.textPosition === "top", paint);
  const cta = callToAction(design, layout.band);
  return resolveFrameSpec({
    kind: "qrdx.frame",
    version: 1,
    artboard: { width: WIDTH, height: layout.height },
    qr: {
      x: CODE_X,
      y: layout.qrY,
      size: CODE,
      padding: PADDING,
      radius: 30,
    },
    colors: {
      frame: design.frameColor,
      text: design.textColor,
      ...(gradient && { accent: design.endColor }),
    },
    shapes: [...layout.shapes, ...cta.shapes],
    labels: cta.labels,
  });
}

export interface QrArea {
  x: number;
  y: number;
  size: number;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * The spec with its code moved or resized, or null when that isn't allowed.
 * The area is kept inside the artboard with its light padding, on an opaque
 * plate, so artwork never shows through the quiet zone; the engine refuses a
 * spot where a label would cover it.
 */
export function placeQrArea(spec: FrameSpec, area: QrArea): FrameSpec | null {
  const { width, height } = spec.artboard;
  const short = Math.min(width, height);
  const share = Math.max(
    (spec.qr.padding ?? 0) / spec.qr.size,
    // Over the engine's 4% minimum, so rounding never dips under it
    FRAME_SPEC_LIMITS.minPadding + 0.005,
  );
  const smallest = Math.ceil(short * FRAME_SPEC_LIMITS.minQrShare * 10) / 10;
  const largest = Math.floor((short / (1 + 2 * share)) * 10 - 1) / 10;
  const size = tenth(Math.min(largest, Math.max(smallest, area.size)));
  const padding = Math.ceil(size * share * 10) / 10;
  const within = (value: number, side: number) =>
    tenth(Math.min(side - size - padding, Math.max(padding, value)));
  const { plate: _plate, radius = 0, ...qr } = spec.qr;
  try {
    return resolveFrameSpec({
      ...spec,
      qr: {
        ...qr,
        x: within(area.x, width),
        y: within(area.y, height),
        size,
        padding,
        radius: Math.min(radius, size / 2),
      },
    });
  } catch {
    return null;
  }
}

/** The spec as the JSON a file holds. */
export const studioSpecJson = (spec: FrameSpec) =>
  `${JSON.stringify(spec, null, 2)}\n`;
