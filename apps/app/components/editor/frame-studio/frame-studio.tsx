"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { DocumentDownload, DocumentUpload, Global } from "iconsax-reactjs";
import { useTranslations } from "next-intl";
import { importFrameSvg } from "qrdx";
import type { FrameSpec } from "qrdx/types";
import { useId, useMemo, useState } from "react";
import { PublishFrameDialog } from "@/components/community/publish-frame-dialog";
import { withoutShape } from "@/components/editor/control-sections/frame-shapes";
import { useEditableStyle } from "@/components/editor/style-scope";
import {
  buildStudioSpec,
  DEFAULT_STUDIO_DESIGN,
  placeQrArea,
  type QrArea,
  studioSpecJson,
} from "@/lib/frames/studio";
import { useCreateTheme } from "@/lib/hooks/themes/use-theme-mutations";
import { useSessionGuard } from "@/lib/hooks/use-gaurds";
import { soundEvent } from "@/lib/sound/emit";
import { DesignFields } from "./design-fields";
import { StudioPreview } from "./studio-preview";

const MAX_SVG_BYTES = 200_000;

/** Saves the spec as a file, without leaving the page. */
function downloadSpec(spec: FrameSpec) {
  const url = URL.createObjectURL(
    new Blob([studioSpecJson(spec)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "qrdx-frame.json";
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Design a frame, or put the code on your own SVG artwork, in the browser.
 * The result is a frame spec: use it on the code, export it as JSON, save it
 * with your themes or publish it to the community.
 */
export function FrameStudio({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("editor.controlSections.frameStudio");
  const id = useId();
  const { style, setStyle } = useEditableStyle();
  const { checkValidSession } = useSessionGuard();
  const createTheme = useCreateTheme();
  const [mode, setMode] = useState<"design" | "upload">("design");
  const [design, setDesign] = useState(DEFAULT_STUDIO_DESIGN);
  const [artwork, setArtwork] = useState<FrameSpec | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const designed = useMemo(() => buildStudioSpec(design), [design]);
  const spec = mode === "design" ? designed : artwork;
  const frame = spec ? ({ style: "custom", spec } as const) : null;

  const upload = async (file: File) => {
    setError(null);
    if (file.size > MAX_SVG_BYTES) {
      setError(t("svgTooLarge"));
      return;
    }
    // Converted here, in the browser: the file is never sent anywhere
    const result = importFrameSvg(await file.text());
    if (result.ok) {
      setArtwork(result.spec);
      setSaved(false);
    } else {
      setError(result.error);
    }
  };
  const moveCode = (area: QrArea) => {
    setSaved(false);
    setArtwork((current) =>
      current ? (placeQrArea(current, area) ?? current) : current,
    );
  };
  const save = () => {
    if (!(frame && checkValidSession("save_design"))) return;
    createTheme.mutate(
      { name: name.trim(), style: { ...withoutShape(style), frame } },
      { onSuccess: () => setSaved(true) },
    );
  };

  return (
    <>
      <Dialog onOpenChange={onOpenChange} open={open}>
        {/* Above the editor's Frame panel (z-[120]), below the color
            picker (z-[130]) and the publish dialog (z-[131]) */}
        <DialogPortal>
          <DialogOverlay className="z-[124]" />
        </DialogPortal>
        <DialogContent className="z-[125] flex max-h-[92dvh] flex-col gap-4 overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>

          <div className="flex gap-1.5">
            {(["design", "upload"] as const).map((item) => (
              <Button
                aria-pressed={mode === item}
                key={item}
                onClick={() => {
                  setMode(item);
                  setSaved(false);
                }}
                size="sm"
                type="button"
                variant={mode === item ? "default" : "outline"}
              >
                {t(item === "design" ? "designTab" : "uploadTab")}
              </Button>
            ))}
          </div>

          <div className="grid gap-6 md:grid-cols-[18rem_1fr]">
            <div className="min-w-0 md:sticky md:top-0 md:self-start">
              {spec && (
                <StudioPreview
                  onMoveCode={mode === "upload" ? moveCode : undefined}
                  spec={spec}
                />
              )}
            </div>

            <div className="min-w-0 space-y-4">
              {mode === "design" ? (
                <DesignFields
                  design={design}
                  onChange={(changes) => {
                    setSaved(false);
                    setDesign((current) => ({ ...current, ...changes }));
                  }}
                />
              ) : (
                <div className="space-y-2">
                  <label
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed p-4 text-sm focus-within:ring-[3px] focus-within:ring-ring/40 hover:bg-accent/40"
                    htmlFor={`${id}-svg`}
                  >
                    <DocumentUpload aria-hidden className="size-5 shrink-0" />
                    {t("chooseSvg")}
                    <input
                      accept=".svg,image/svg+xml"
                      className="sr-only"
                      id={`${id}-svg`}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void upload(file);
                        event.target.value = "";
                      }}
                      type="file"
                    />
                  </label>
                  {error && (
                    <p className="text-destructive text-sm" role="alert">
                      {error}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {t("safeZoneHint")}
                  </p>
                </div>
              )}
            </div>
          </div>

          {frame && (
            <div className="space-y-3 border-t pt-4">
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor={`${id}-name`}>
                  {t("name")}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id={`${id}-name`}
                    maxLength={50}
                    onChange={(event) => {
                      setName(event.target.value);
                      setSaved(false);
                    }}
                    value={name}
                  />
                  <Button
                    disabled={!name.trim() || createTheme.isPending || saved}
                    onClick={save}
                    type="button"
                    variant="outline"
                  >
                    {saved ? t("saved") : t("save")}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  onClick={() => downloadSpec(frame.spec)}
                  type="button"
                  variant="outline"
                >
                  <DocumentDownload aria-hidden className="size-4" />
                  {t("exportJson")}
                </Button>
                <Button
                  onClick={() => {
                    if (checkValidSession("publish_frame")) {
                      setPublishOpen(true);
                    }
                  }}
                  type="button"
                  variant="outline"
                >
                  <Global aria-hidden className="size-4" />
                  {t("publish")}
                </Button>
                <Button
                  onClick={() => {
                    setStyle({ ...withoutShape(style), frame });
                    soundEvent("tick");
                    onOpenChange(false);
                  }}
                  type="button"
                >
                  {t("useFrame")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {frame && publishOpen && (
        <PublishFrameDialog
          defaultName={name}
          frame={frame}
          onOpenChange={setPublishOpen}
          open={publishOpen}
        />
      )}
    </>
  );
}
