"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { useTranslations } from "next-intl";
import { FRAME_TEXT_MAX_LENGTH } from "qrdx";
import { useId } from "react";
import { IconPicker } from "@/components/editor/control-sections/custom-frame-fields";
import { FrameColorField } from "@/components/editor/control-sections/frame-fields";
import {
  STUDIO_FONTS,
  STUDIO_SHAPES,
  type StudioDesign,
} from "@/lib/frames/studio";

/** One choice of a few, as a row of buttons. */
function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; name: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-1.5 font-medium text-xs">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <Button
            aria-pressed={option.id === value}
            key={option.id}
            onClick={() => onChange(option.id)}
            size="sm"
            type="button"
            variant={option.id === value ? "default" : "outline"}
          >
            {option.name}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

/** Everything a designed frame is made of. */
export function DesignFields({
  design,
  onChange,
}: {
  design: StudioDesign;
  onChange: (changes: Partial<StudioDesign>) => void;
}) {
  const t = useTranslations("editor.controlSections.frameStudio");
  const id = useId();
  const shapeNames = {
    rounded: t("shapes.rounded"),
    badge: t("shapes.badge"),
    ticket: t("shapes.ticket"),
    bubble: t("shapes.bubble"),
    phone: t("shapes.phone"),
  };
  const fontNames = {
    sans: t("fonts.sans"),
    serif: t("fonts.serif"),
    mono: t("fonts.mono"),
  };

  return (
    <div className="space-y-4">
      <Choices
        label={t("shape")}
        onChange={(shape) => onChange({ shape })}
        options={STUDIO_SHAPES.map((shape) => ({
          id: shape,
          name: shapeNames[shape],
        }))}
        value={design.shape}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {(["text", "secondaryText"] as const).map((field) => (
          <div className="space-y-1.5" key={field}>
            <Label className="text-xs" htmlFor={`${id}-${field}`}>
              {t(field === "text" ? "label" : "secondLine")}
            </Label>
            <Input
              id={`${id}-${field}`}
              maxLength={FRAME_TEXT_MAX_LENGTH}
              onChange={(event) => onChange({ [field]: event.target.value })}
              value={design[field]}
            />
          </div>
        ))}
      </div>
      <Choices
        label={t("textPosition")}
        onChange={(textPosition) => onChange({ textPosition })}
        options={[
          { id: "top", name: t("top") },
          { id: "bottom", name: t("bottom") },
        ]}
        value={design.textPosition}
      />
      <Choices
        label={t("font")}
        onChange={(font) => onChange({ font })}
        options={STUDIO_FONTS.map((font) => ({
          id: font,
          name: fontNames[font],
        }))}
        value={design.font}
      />
      <Choices
        label={t("weight")}
        onChange={(weight) => onChange({ weight })}
        options={[
          { id: "bold", name: t("bold") },
          { id: "regular", name: t("regular") },
        ]}
        value={design.weight}
      />
      {design.icon ? (
        <div className="space-y-2">
          <IconPicker
            current={design.icon}
            onPick={(icon) => onChange({ icon })}
            taken={[]}
          />
          <Button
            onClick={() => onChange({ icon: null })}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t("removeIcon")}
          </Button>
        </div>
      ) : (
        <Button
          onClick={() => onChange({ icon: "wifi" })}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("addIcon")}
        </Button>
      )}
      <Choices
        label={t("fill")}
        onChange={(fill) => onChange({ fill })}
        options={[
          { id: "solid", name: t("solid") },
          { id: "vertical", name: t("vertical") },
          { id: "horizontal", name: t("horizontal") },
        ]}
        value={design.fill}
      />
      <div className="grid grid-cols-2 gap-3">
        <FrameColorField
          id={`${id}-frame-color`}
          label={t("frameColor")}
          onChange={(frameColor) => onChange({ frameColor })}
          value={design.frameColor}
        />
        <FrameColorField
          id={`${id}-text-color`}
          label={t("textColor")}
          onChange={(textColor) => onChange({ textColor })}
          value={design.textColor}
        />
        {design.fill !== "solid" && (
          <>
            <FrameColorField
              id={`${id}-end-color`}
              label={t("endColor")}
              onChange={(endColor) => onChange({ endColor })}
              value={design.endColor}
            />
            {design.middleColor && (
              <FrameColorField
                id={`${id}-middle-color`}
                label={t("middleColor")}
                onChange={(middleColor) => onChange({ middleColor })}
                value={design.middleColor}
              />
            )}
          </>
        )}
      </div>
      {design.fill !== "solid" && (
        <Button
          onClick={() =>
            onChange({
              middleColor: design.middleColor ? null : "#db2777",
            })
          }
          size="sm"
          type="button"
          variant="ghost"
        >
          {design.middleColor ? t("removeMiddleColor") : t("addMiddleColor")}
        </Button>
      )}
    </div>
  );
}
