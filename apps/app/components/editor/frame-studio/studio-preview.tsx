"use client";

import { useTranslations } from "next-intl";
import { QRCodeSVG, type ScanScoreResult } from "qrdx";
import type { FrameSpec } from "qrdx/types";
import { useEffect, useMemo, useState } from "react";
import { scanScoreProps, useGradeLabels } from "@/components/editor/scan-score";
import {
  useEditableStyle,
  useEditorValue,
} from "@/components/editor/style-scope";
import type { QrArea } from "@/lib/frames/studio";
import { getScanScoreOffPage } from "@/lib/scan-score/off-page";
import { SafeZone } from "./safe-zone";

const SCORE_DEBOUNCE_MS = 700;

/**
 * Your code in the frame as it is being designed, with its scan score. With
 * `onMoveCode`, the code's area can be dragged and resized on it.
 */
export function StudioPreview({
  spec,
  onMoveCode,
}: {
  spec: FrameSpec;
  onMoveCode?: (area: QrArea) => void;
}) {
  const t = useTranslations("editor.controlSections.frameStudio");
  const grades = useGradeLabels();
  const { style } = useEditableStyle();
  const value = useEditorValue();
  const props = useMemo(
    () =>
      scanScoreProps(
        // The frame takes the place of a shaped code, as in the editor
        { ...style, shape: undefined, frame: { style: "custom", spec } },
        value,
      ),
    [spec, style, value],
  );
  const key = JSON.stringify(props);
  const [scored, setScored] = useState<{
    key: string;
    result: ScanScoreResult;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      getScanScoreOffPage(JSON.parse(key), { signal: controller.signal })
        .then((result) => {
          if (!controller.signal.aborted) setScored({ key, result });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            console.error("Scan score failed:", error);
          }
        });
    }, SCORE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  const result = scored?.result;
  const failed = result?.checks.filter((check) => !check.passed) ?? [];

  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-muted/40 p-4">
        <div className="relative mx-auto w-full max-w-72">
          <QRCodeSVG {...props} className="block h-auto w-full" />
          {onMoveCode && <SafeZone onChange={onMoveCode} spec={spec} />}
        </div>
      </div>
      <p aria-live="polite" className="text-center text-sm tabular-nums">
        {result
          ? t("scanScore", {
              score: String(result.score),
              grade: grades[result.grade],
            })
          : t("checking")}
      </p>
      {failed.length > 0 && scored?.key === key && (
        <ul className="space-y-1 text-muted-foreground text-xs">
          {failed.map((check) => (
            <li key={check.id}>{check.fix ?? check.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
