"use client";

import { useTranslations } from "next-intl";
import type { FrameSpec } from "qrdx/types";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import type { QrArea } from "@/lib/frames/studio";

/** A keyboard step, as a share of the artboard's width. */
const STEP = 0.01;

/**
 * The code's protected area over the frame preview: drag it to move the
 * code, drag the corner to resize it. Arrow keys do the same.
 */
export function SafeZone({
  spec,
  onChange,
}: {
  spec: FrameSpec;
  onChange: (area: QrArea) => void;
}) {
  const t = useTranslations("editor.controlSections.frameStudio");
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    startX: number;
    startY: number;
    area: QrArea;
    resize: boolean;
  } | null>(null);
  const { width, height } = spec.artboard;
  const { x, y, size } = spec.qr;
  const padding = spec.qr.padding ?? 0;
  const percent = (value: number, of: number) => `${(value / of) * 100}%`;

  const start = (event: PointerEvent<HTMLElement>, resize: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      startX: event.clientX,
      startY: event.clientY,
      area: { x, y, size },
      resize,
    };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    const box = root.current?.getBoundingClientRect();
    if (!(from && box?.width)) return;
    const unit = width / box.width;
    const dx = (event.clientX - from.startX) * unit;
    const dy = (event.clientY - from.startY) * unit;
    const { area } = from;
    onChange(
      from.resize
        ? { ...area, size: area.size + Math.max(dx, dy) }
        : { ...area, x: area.x + dx, y: area.y + dy },
    );
  };
  const end = () => {
    drag.current = null;
  };
  const key = (event: KeyboardEvent, resize: boolean) => {
    const step = width * STEP;
    const [dx, dy] = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key] ?? [0, 0];
    if (!(dx || dy)) return;
    event.preventDefault();
    onChange(
      resize ? { x, y, size: size + dx + dy } : { x: x + dx, y: y + dy, size },
    );
  };

  return (
    <div className="pointer-events-none absolute inset-0" ref={root}>
      <div
        className="pointer-events-auto absolute border-2 border-foreground border-dashed outline-2 outline-background"
        style={{
          left: percent(x - padding, width),
          top: percent(y - padding, height),
          width: percent(size + 2 * padding, width),
          height: percent(size + 2 * padding, height),
        }}
      >
        <button
          aria-label={t("moveCodeArea")}
          className="absolute inset-0 cursor-move touch-none rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/60"
          onKeyDown={(event) => key(event, false)}
          onPointerCancel={end}
          onPointerDown={(event) => start(event, false)}
          onPointerMove={move}
          onPointerUp={end}
          type="button"
        />
        <button
          aria-label={t("resizeCodeArea")}
          className="absolute -right-3 -bottom-3 size-6 cursor-nwse-resize touch-none rounded-full border-2 border-background bg-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60"
          onKeyDown={(event) => key(event, true)}
          onPointerCancel={end}
          onPointerDown={(event) => start(event, true)}
          onPointerMove={move}
          onPointerUp={end}
          type="button"
        />
      </div>
    </div>
  );
}
