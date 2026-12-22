"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { useTranslations } from "next-intl";
import { getQRSymbol } from "qrdx/core";
import { useState } from "react";
import {
  BACKGROUND_SIZE,
  cardName,
  cardRole,
  drawBackground,
  emailSignature,
} from "@/lib/landing/share-assets";
import type { LandingTheme } from "@/types/landing";
import type { ContactProps } from "./contact";

/** Email signature and video call background, in the page editor. */
export function ContactShareAssets({
  contact,
  shareUrl,
  theme,
}: {
  contact: ContactProps;
  shareUrl: string | null;
  theme: LandingTheme;
}) {
  const t = useTranslations(
    "app.dashboard.pages.blockEditors.contactEditor.shareAssets",
  );
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);

  if (!shareUrl) {
    return <p className="text-muted-foreground text-xs">{t("noCode")}</p>;
  }

  const signature = () => emailSignature(contact, shareUrl, t("saveMyContact"));

  const copy = async (asHtmlSource: boolean) => {
    const { html, text } = signature();
    try {
      if (asHtmlSource) {
        await navigator.clipboard.writeText(html);
      } else {
        // Rich text: pastes formatted into a mail client's signature box.
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ]);
      }
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  };

  const download = () => {
    const canvas = document.createElement("canvas");
    canvas.width = BACKGROUND_SIZE.width;
    canvas.height = BACKGROUND_SIZE.height;
    const context = canvas.getContext("2d");
    if (!context) {
      setStatus("failed");
      return;
    }
    drawBackground(context, {
      name: cardName(contact),
      role: cardRole(contact),
      modules: getQRSymbol({ value: shareUrl, level: "M" }).modules,
      background: theme.colors.primary,
      foreground: theme.colors.primaryForeground,
    });
    canvas.toBlob((blob) => {
      if (!blob) {
        setStatus("failed");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "video-background.png";
      link.click();
      URL.revokeObjectURL(link.href);
    }, "image/png");
  };

  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">{t("title")}</legend>
      <p className="text-muted-foreground text-xs">{t("hint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => copy(false)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("copySignature")}
        </Button>
        <Button
          onClick={() => copy(true)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("copyHtml")}
        </Button>
        <Button onClick={download} size="sm" type="button" variant="outline">
          {t("downloadBackground")}
        </Button>
      </div>
      <p aria-live="polite" className="text-muted-foreground text-xs">
        {status === "copied" && t("copied")}
        {status === "failed" && t("failed")}
      </p>
    </fieldset>
  );
}
