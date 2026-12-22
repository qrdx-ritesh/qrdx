"use client";

import { authClient } from "@repo/auth/client";
import { CANONICAL_HOST } from "@repo/config";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { useQuery } from "@tanstack/react-query";
import { DocumentUpload, Global, MagicStar } from "iconsax-reactjs";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import {
  type AnyQRFrame,
  BUILT_IN_FRAMES,
  frameSpecOf,
  getBuiltInFrame,
  QRCodeSVG,
} from "qrdx";
import { useContext, useId, useMemo, useState } from "react";
import { getSavedCommunityFrames } from "@/actions/community";
import { useEditableStyle } from "@/components/editor/style-scope";
import { peekOfficialEntryOfSpec } from "@/lib/frames/library";
import { useFrameLibrary } from "@/lib/frames/use-frame-library";
import { useSessionGuard } from "@/lib/hooks/use-gaurds";
import { soundEvent } from "@/lib/sound/emit";
import { SectionContext } from "../section-context";
import { FrameSpecFields } from "./custom-frame-fields";
import { type FrameChoice, FramePicker, OFFICIAL_PREFIX } from "./frame-picker";
import {
  FRAME_SHAPE_IDS,
  type FrameShapeId,
  frameShapeOf,
  type ShapedCodes,
  ShapePreview,
  useShapedCodes,
  withoutShape,
} from "./frame-shapes";
import { carryFrameSettings, customFrameName } from "./frame-specs";
import { FrameTextPresets } from "./frame-text-presets";

// One picker for every frame: the engine's built-in frames (the classic
// call-to-action frames), the shaped codes, QRdx's official frame library
// (frame specs, loaded on demand from the engine's catalogue,
// lib/frames/library.ts) and the frames you saved from the community.
// Every frame is a frame spec, so all of them are edited the same way:
// labels, colors, text size and icons through the spec (FrameSpecFields).
//
// A built-in frame keeps its style name in the design ({ style: "border",
// text, color, … }), as saved designs, links, the image API, the CLI and
// code snippets hold it: it draws the engine's spec for that style, and
// every field the editor changes (text, second line, colors, text size)
// lives on the frame itself, so there is nothing to convert.

// Opened rarely: kept out of the editor's first load
const ImportFrameDialog = dynamic(() =>
  import("@/components/community/import-frame-dialog").then(
    (module) => module.ImportFrameDialog,
  ),
);
const FrameStudio = dynamic(() =>
  import("@/components/editor/frame-studio/frame-studio").then(
    (module) => module.FrameStudio,
  ),
);
const PublishFrameDialog = dynamic(() =>
  import("@/components/community/publish-frame-dialog").then(
    (module) => module.PublishFrameDialog,
  ),
);

const NONE = "none";
const SAVED_PREFIX = "saved:";
const THEME_PREFIX = "theme:";
const SHAPE_PREFIX = "shape:";
const CUSTOM_ID = "custom";

/** Name for the collapsed Frame header. */
export function frameName(frame: AnyQRFrame | undefined, none: string) {
  if (!frame || frame.style === "none") return none;
  if (frame.style === "custom") return customFrameName(frame);
  return getBuiltInFrame(frame.style)?.name ?? none;
}

/**
 * The custom frames of your workspace's themes (where Frame Studio saves).
 * The themes action is loaded only when the list is fetched, so the Frame
 * panel doesn't pull the database module into every page that shows it.
 */
function useThemeFrames() {
  const { data: session } = authClient.useSession();
  return useQuery({
    // Same key as useThemesData, without importing it (it loads the action)
    queryKey: ["themes", "list"],
    queryFn: async () => (await import("@/actions/qr-themes")).getThemes(),
    enabled: Boolean(session?.user),
    placeholderData: [],
    staleTime: 1000 * 60 * 5,
  });
}

/** Frames saved from the community, for the signed-in picker. */
function useSavedFrames() {
  const { data: session } = authClient.useSession();
  return useQuery({
    queryKey: ["community", "saved-frames", session?.user?.id ?? null],
    queryFn: () => getSavedCommunityFrames(),
    enabled: Boolean(session?.user),
    staleTime: 60_000,
  });
}

/**
 * The frame picker on its own: the built-in frames, the shaped codes, the
 * official library and the frames you saved, with Upload SVG beside the
 * search (an SVG of your own becomes a custom frame). One choice at a time:
 * picking a frame or a shaped code replaces the one before. A built-in frame keeps the text and colors
 * chosen so far; a ready-made frame comes as its tile shows it. Pass
 * `shapes` when the shaped code panel is shown elsewhere (FrameControls);
 * on its own the picker shows the panel under it.
 */
export function FrameStylePicker({
  active = true,
  shapes: given,
}: {
  active?: boolean;
  shapes?: ShapedCodes;
}) {
  const t = useTranslations("editor.controlSections.frameControls");
  const { style, setStyle } = useEditableStyle();
  const own = useShapedCodes();
  const shapes = given ?? own;
  const frame: AnyQRFrame = style.frame ?? { style: "none" };
  const custom = frame.style === "custom" ? frame : null;
  const { data: community = [] } = useSavedFrames();
  const { data: themes } = useThemeFrames();
  // Saved frames: the community ones, then the custom frames of your
  // workspace's themes (where Frame Studio saves)
  const saved = useMemo(() => {
    const list = community.map((item) => ({
      id: `${SAVED_PREFIX}${item.id}`,
      name: item.name,
      frame: item.frame,
    }));
    const seen = new Set(list.map((item) => JSON.stringify(item.frame.spec)));
    for (const theme of themes ?? []) {
      const own = theme.style?.frame;
      if (own?.style !== "custom") continue;
      const spec = JSON.stringify(own.spec);
      if (seen.has(spec)) continue;
      seen.add(spec);
      list.push({
        id: `${THEME_PREFIX}${theme.id}`,
        name: theme.name,
        frame: own,
      });
    }
    return list;
  }, [community, themes]);
  const [studioOpen, setStudioOpen] = useState(false);
  const { checkValidSession } = useSessionGuard();
  const [importOpen, setImportOpen] = useState(false);
  // The dialog loads on first open, then stays mounted (for its exit)
  const [importUsed, setImportUsed] = useState(false);

  // A frame (a picked or an uploaded one) takes the place of a shaped code
  // (frame-shapes.tsx)
  const setFrame = (next: AnyQRFrame) =>
    setStyle({ ...withoutShape(style), frame: next });
  const shape = frameShapeOf(style) ?? shapes.current;

  // The picker's own tiles: no frame, the built-in frames, the shaped
  // codes, saved frames. Official frames come from the library
  // (frame-picker.tsx).
  const choices = useMemo(() => {
    const list: FrameChoice[] = [
      {
        id: NONE,
        name: t("none"),
        frame: { style: "none" },
        group: "built-in",
        keywords: "no frame plain square",
      },
      ...BUILT_IN_FRAMES.map(
        (item): FrameChoice => ({
          id: item.style,
          name: item.name,
          frame: { style: item.style, text: "" },
          group: "built-in",
          keywords: `classic built-in ${item.tags.join(" ")}`,
        }),
      ),
      ...FRAME_SHAPE_IDS.map(
        (id): FrameChoice => ({
          id: `${SHAPE_PREFIX}${id}`,
          name: shapes.names[id],
          frame: { style: "none" },
          group: "shape",
          keywords: `shape shaped code ${id} round heart outline upload`,
        }),
      ),
      ...saved.map(
        (item): FrameChoice => ({
          id: item.id,
          name: item.name,
          frame: item.frame,
          group: "saved",
          keywords: "saved community studio theme",
        }),
      ),
    ];
    return list;
  }, [saved, shapes.names, t]);

  // Name official frames (and keep the picker current) as the library loads
  useFrameLibrary({ withIndex: Boolean(custom) });
  const official = custom ? peekOfficialEntryOfSpec(custom.spec) : undefined;

  const value = (() => {
    if (shape && frame.style === "none") return `${SHAPE_PREFIX}${shape}`;
    if (!custom) return frame.style as string;
    if (official) return `${OFFICIAL_PREFIX}${official.id}`;
    const json = JSON.stringify(custom.spec);
    const match = saved.find(
      (item) => JSON.stringify(item.frame.spec) === json,
    );
    return match ? `${SAVED_PREFIX}${match.id}` : CUSTOM_ID;
  })();

  const pickerChoices =
    value === CUSTOM_ID && custom
      ? [
          ...choices,
          {
            id: CUSTOM_ID,
            name: "Custom",
            frame: custom,
            group: "custom" as const,
          },
        ]
      : choices;

  const pick = (id: string, picked: AnyQRFrame) => {
    if (id.startsWith(SHAPE_PREFIX)) {
      // Plays its own sound, and clears the frame
      shapes.pick(id.slice(SHAPE_PREFIX.length) as FrameShapeId);
      return;
    }
    soundEvent("tick");
    if (picked.style === "custom") {
      // A ready-made frame looks like its tile: its own labels and colors.
      setFrame(id === CUSTOM_ID && custom ? custom : picked);
      return;
    }
    // A built-in frame keeps the text and colors chosen so far.
    setFrame({ ...carryFrameSettings(frame), style: picked.style });
  };

  const currentName =
    frame.style !== "none"
      ? frameName(frame, t("none"))
      : shape
        ? shapes.names[shape]
        : t("none");

  return (
    <>
      <FramePicker
        action={
          <div className="flex shrink-0 gap-1.5">
            <Button
              onClick={() => setStudioOpen(true)}
              size="sm"
              title={t("frameStudio")}
              type="button"
              variant="outline"
            >
              <MagicStar aria-hidden className="size-4" />
              <span className="sr-only @[28rem]/frame-search:not-sr-only">
                {t("frameStudio")}
              </span>
            </Button>
            <Button
              onClick={() => {
                if (!checkValidSession("upload_frame")) return;
                setImportUsed(true);
                setImportOpen(true);
              }}
              size="sm"
              title={t("uploadSvg")}
              type="button"
              variant="outline"
            >
              <DocumentUpload aria-hidden className="size-4" />
              {/* Icon only in the preview's narrow frame menu */}
              <span className="sr-only @[20rem]/frame-search:not-sr-only">
                {t("uploadSvg")}
              </span>
            </Button>
          </div>
        }
        active={active}
        choices={pickerChoices}
        currentName={currentName}
        onPick={pick}
        preview={(option, id) =>
          id.startsWith(SHAPE_PREFIX) ? (
            <ShapePreview
              id={id.slice(SHAPE_PREFIX.length) as FrameShapeId}
              silhouette={shapes.silhouette}
            />
          ) : (
            <QRCodeSVG
              bgColor="#ffffff"
              bodyPattern="square"
              cornerEyeDotPattern="square"
              cornerEyePattern="square"
              fgColor="#000000"
              frame={
                option.style === "custom" || !frame.color
                  ? option
                  : // Built-in tiles take the chosen frame color
                    { ...option, color: frame.color }
              }
              size={40}
              style={{ maxHeight: "100%", maxWidth: "100%" }}
              value={CANONICAL_HOST}
            />
          )
        }
        value={value}
      />
      {given ? null : (
        <div className="mt-3 space-y-3 empty:hidden">{own.panel}</div>
      )}
      {studioOpen && (
        <FrameStudio onOpenChange={setStudioOpen} open={studioOpen} />
      )}
      {importUsed && (
        <ImportFrameDialog
          onImported={(imported) => {
            setFrame({ style: "custom", spec: imported });
            soundEvent("tick");
          }}
          onOpenChange={setImportOpen}
          open={importOpen}
        />
      )}
    </>
  );
}

export function FrameControls() {
  const { style } = useEditableStyle();
  const shapes = useShapedCodes();
  // Inside a collapsed section the picker waits (nothing is on screen)
  const section = useContext(SectionContext);
  const active = section ? section.isExpanded : true;

  return (
    <div className="space-y-4">
      <FrameStylePicker active={active} shapes={shapes} />

      {shapes.panel}

      <FrameFields
        shaped={frameShapeOf(style) !== null || shapes.current !== null}
      />
    </div>
  );
}

/**
 * Everything the Frame section shows under the picker: the frame's labels,
 * colors, icons and text size (its spec), Publish frame for a custom one,
 * or, with no frame, label ideas that add one. The Frame
 * section, and the preview's frame toolbar.
 */
export function FrameFields({
  shaped: given,
}: {
  /** A shaped code is on (or being uploaded): no label field then */
  shaped?: boolean;
}) {
  const t = useTranslations("editor.controlSections.frameControls");
  const { style, setStyle } = useEditableStyle();
  const { checkValidSession } = useSessionGuard();
  const frame: AnyQRFrame = style.frame ?? { style: "none" };
  const custom = frame.style === "custom" ? frame : null;
  // Every frame is edited through its spec: its own, or its style's
  const spec = frameSpecOf(frame);
  const [publishOpen, setPublishOpen] = useState(false);
  // The dialog loads on first open, then stays mounted (for its exit)
  const [publishUsed, setPublishUsed] = useState(false);

  // Editing a frame's fields keeps it as it is (a new frame, picked or
  // uploaded, comes from FrameStylePicker)
  const setFrame = (next: AnyQRFrame) =>
    setStyle({ ...withoutShape(style), frame: next });
  const shaped = given ?? frameShapeOf(style) !== null;

  return (
    <>
      {spec ? (
        <FrameSpecFields frame={frame} onChange={setFrame} spec={spec} />
      ) : (
        !shaped && <NoFrameFields />
      )}

      {custom && (
        <Button
          onClick={() => {
            if (!checkValidSession("publish_frame")) return;
            setPublishUsed(true);
            setPublishOpen(true);
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <Global aria-hidden className="size-4" />
          {t("publishFrame")}
        </Button>
      )}

      <p className="text-muted-foreground text-xs">
        {t("theFrameIsAddedAround")}
      </p>

      {custom && publishUsed && (
        <PublishFrameDialog
          frame={custom}
          onOpenChange={setPublishOpen}
          open={publishOpen}
        />
      )}
    </>
  );
}

/**
 * With no frame: the label field, waiting for a frame, and label ideas
 * (picking one adds the default frame with that label).
 */
function NoFrameFields() {
  const t = useTranslations("editor.controlSections.frameControls");
  // Its own id: the side panel and the preview's toolbar both show it
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label className="text-xs" htmlFor={id}>
        {t("label")}
      </Label>
      <Input disabled id={id} placeholder={t("pickAFrameFirst")} />
      <FrameTextPresets />
    </div>
  );
}
