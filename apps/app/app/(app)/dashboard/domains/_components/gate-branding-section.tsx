"use client";

import { toast } from "@repo/design-system";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { saveGateScreenBranding } from "@/actions/custom-domains";
import { PageSection } from "@/components/app-shell/page-section";
import { useAvailability } from "@/components/availability-provider";
import type { GateBranding } from "@/lib/age-gate/branding";
import { UploadButton } from "@/lib/files/components/upload-button";

const DEFAULT_ACCENT = "#155dfc";

/**
 * The workspace's default logo and button color for the gate screen on its
 * custom domains (lib/age-gate/branding), for owners and admins.
 */
export function GateBrandingSection({
  branding,
  canEdit,
}: {
  branding: GateBranding | null;
  /** False when the plan has no custom domains: removing only */
  canEdit: boolean;
}) {
  const t = useTranslations("app.dashboard.domains.gateBranding");
  const id = useId();
  const { has } = useAvailability();
  const [saved, setSaved] = useState(branding);
  const [logo, setLogo] = useState(branding?.logo ?? "");
  const [accent, setAccent] = useState(branding?.accentColor ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const disabled = !canEdit || isPending;

  const save = (input: GateBranding | null) =>
    startTransition(async () => {
      setError(null);
      try {
        const result = await saveGateScreenBranding(input);
        if (!result.success) {
          setError(result.error.message);
          return;
        }
        setSaved(result.data);
        setLogo(result.data?.logo ?? "");
        setAccent(result.data?.accentColor ?? "");
        toast.success(result.data ? t("saved") : t("removed"));
      } catch {
        setError(t("failed"));
      }
    });

  return (
    <PageSection description={t("description")} title={t("title")}>
      <form
        className="max-w-xl space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          save({ logo: logo.trim(), accentColor: accent.trim() });
        }}
      >
        {!canEdit && (
          <p className="text-muted-foreground text-sm">{t("planNeeded")}</p>
        )}
        <div className="space-y-2">
          <Label htmlFor={`${id}-logo`}>{t("logo")}</Label>
          <div className="flex gap-2">
            <Input
              className="min-w-0 flex-1"
              disabled={disabled}
              id={`${id}-logo`}
              inputMode="url"
              onChange={(event) => setLogo(event.target.value)}
              placeholder="https://"
              type="url"
              value={logo}
            />
            {has("fileStorage") && (
              <UploadButton
                disabled={disabled}
                kinds={["image"]}
                onUploaded={([file]) => {
                  if (file) setLogo(file.url);
                }}
                variant="outline"
              >
                {t("upload")}
              </UploadButton>
            )}
          </div>
          <p className="text-muted-foreground text-xs">{t("logoHint")}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-accent`}>{t("accent")}</Label>
          <div className="flex gap-2">
            <Input
              aria-label={t("pickColor")}
              className="w-12 shrink-0 p-1"
              disabled={disabled}
              onChange={(event) => setAccent(event.target.value)}
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_ACCENT}
            />
            <Input
              className="min-w-0 flex-1"
              disabled={disabled}
              id={`${id}-accent`}
              maxLength={7}
              onChange={(event) => setAccent(event.target.value)}
              placeholder={DEFAULT_ACCENT}
              spellCheck={false}
              value={accent}
            />
          </div>
          <p className="text-muted-foreground text-xs">{t("accentHint")}</p>
        </div>
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {saved && (
            <Button
              disabled={isPending}
              onClick={() => save(null)}
              type="button"
              variant="outline"
            >
              {t("remove")}
            </Button>
          )}
          <Button disabled={disabled} type="submit">
            {t("save")}
          </Button>
        </div>
      </form>
    </PageSection>
  );
}
