import { getCustomFrameLayout } from "qrdx";
import { type FrameSpec, frameSpecQrZone, frameSpecSchema } from "qrdx/types";
import { describe, expect, it } from "vitest";
import { specTokens } from "@/components/editor/control-sections/frame-specs";
import {
  buildStudioSpec,
  DEFAULT_STUDIO_DESIGN,
  placeQrArea,
  STUDIO_FONTS,
  STUDIO_SHAPES,
  type StudioDesign,
  studioSpecJson,
} from "@/lib/frames/studio";

const design = (changes: Partial<StudioDesign> = {}): StudioDesign => ({
  ...DEFAULT_STUDIO_DESIGN,
  ...changes,
});

const EVERY_DESIGN = STUDIO_SHAPES.flatMap((shape) =>
  (["top", "bottom"] as const).flatMap((textPosition) =>
    (["", "Table 4"] as const).flatMap((secondaryText) =>
      (["solid", "vertical", "horizontal"] as const).map((fill) =>
        design({
          shape,
          textPosition,
          secondaryText,
          fill,
          icon: secondaryText ? "wifi" : null,
          middleColor: fill === "horizontal" ? "#db2777" : null,
        }),
      ),
    ),
  ),
);

describe("buildStudioSpec", () => {
  it("makes a valid, drawable spec for every layout", () => {
    for (const item of EVERY_DESIGN) {
      const spec = buildStudioSpec(item);
      expect(frameSpecSchema.safeParse(spec).success).toBe(true);
      const layout = getCustomFrameLayout(300, { style: "custom", spec });
      expect(layout.label?.text).toBe("SCAN ME");
    }
  });

  it("keeps the font, weight and second line", () => {
    for (const font of STUDIO_FONTS) {
      const [title, second] = buildStudioSpec(
        design({ font, weight: "regular", secondaryText: "Table 4" }),
      ).labels;
      expect(title?.font).toBe(font === "sans" ? undefined : font);
      expect(title?.weight).toBe("regular");
      expect(second?.text).toBe("Table 4");
    }
  });

  it("cleans and shortens the label", () => {
    const spec = buildStudioSpec(design({ text: `  ${"A".repeat(60)}  ` }));
    expect(spec.labels[0]?.text).toBe("A".repeat(24));
  });

  it("offers the gradient's colors to the frame's color fields", () => {
    const spec = buildStudioSpec(design({ fill: "vertical" }));
    expect([...specTokens(spec)].sort()).toEqual(["accent", "frame", "text"]);
  });

  it("round-trips as the exported JSON", () => {
    const spec = buildStudioSpec(design({ font: "serif" }));
    expect(frameSpecSchema.parse(JSON.parse(studioSpecJson(spec)))).toEqual(
      spec,
    );
  });
});

describe("placeQrArea", () => {
  const artwork: FrameSpec = {
    kind: "qrdx.frame",
    version: 1,
    artboard: { width: 1000, height: 1000 },
    qr: { x: 200, y: 200, size: 600, padding: 36, plate: "none" },
    colors: { frame: "#000000" },
    shapes: [
      { type: "rect", x: 0, y: 0, width: 1000, height: 1000, fill: "frame" },
    ],
    labels: [],
  };

  it("keeps the code and its padding inside the artwork, on a plate", () => {
    for (const area of [
      { x: -500, y: -500, size: 600 },
      { x: 5000, y: 5000, size: 600 },
      { x: 100, y: 100, size: 5000 },
      { x: 100, y: 100, size: 1 },
      { x: 123.4567, y: 98.7654, size: 777.777 },
    ]) {
      const spec = placeQrArea(artwork, area);
      expect(spec).not.toBeNull();
      if (!spec) continue;
      expect(spec.qr.plate).toBeUndefined();
      expect(spec.qr.size).toBeGreaterThanOrEqual(500);
      expect(spec.qr.padding ?? 0).toBeGreaterThanOrEqual(spec.qr.size * 0.04);
      const zone = frameSpecQrZone(spec);
      expect(zone.x0).toBeGreaterThanOrEqual(0);
      expect(zone.y0).toBeGreaterThanOrEqual(0);
      expect(zone.x1).toBeLessThanOrEqual(1000 + 1e-9);
      expect(zone.y1).toBeLessThanOrEqual(1000 + 1e-9);
    }
  });

  it("refuses a spot where a label would cover the code", () => {
    const labelled = buildStudioSpec(design());
    expect(placeQrArea(labelled, { x: 120, y: 420, size: 760 })).toBeNull();
  });
});
