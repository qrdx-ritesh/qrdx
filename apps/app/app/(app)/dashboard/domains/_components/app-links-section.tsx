"use client";

import { toast } from "@repo/design-system";
import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { saveCustomDomainAppLinks } from "@/actions/custom-domains";
import type { CustomDomainView } from "@/app/(app)/dashboard/domains/_lib/domains";
import { LocaleLink as Link } from "@/components/i18n/locale-link";
import type { AppLinks } from "@/lib/app-links/shared";

const lines = (value: string) =>
  value
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter(Boolean);

interface Draft {
  appIds: string;
  paths: string;
  packages: string;
  fingerprints: string;
  appStore: string;
  playStore: string;
}

function toDraft(links: AppLinks | null): Draft {
  return {
    appIds: links?.ios?.appIds.join("\n") ?? "",
    paths: links?.ios?.paths.join("\n") ?? "",
    packages: links?.android.map((app) => app.packageName).join("\n") ?? "",
    fingerprints: [
      ...new Set(links?.android.flatMap((app) => app.fingerprints) ?? []),
    ].join("\n"),
    appStore: links?.stores?.appStore ?? "",
    playStore: links?.stores?.playStore ?? "",
  };
}

/** The settings as the action takes them; every package gets every fingerprint. */
function fromDraft(draft: Draft) {
  const appIds = lines(draft.appIds);
  const fingerprints = lines(draft.fingerprints);
  return {
    ios: appIds.length > 0 ? { appIds, paths: lines(draft.paths) } : null,
    android: lines(draft.packages).map((packageName) => ({
      packageName,
      fingerprints,
    })),
    stores: {
      appStore: draft.appStore.trim() || null,
      playStore: draft.playStore.trim() || null,
    },
  };
}

/**
 * "App links" on a verified domain (owners and admins): the iOS and Android
 * apps that may open its short links (lib/app-links).
 */
export function AppLinksSection({
  domain,
  onSaved,
}: {
  domain: CustomDomainView;
  onSaved: (domain: CustomDomainView) => void;
}) {
  const t = useTranslations("app.dashboard.domains.appLinks");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => toDraft(domain.appLinks));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const set = (patch: Partial<Draft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const save = () =>
    startTransition(async () => {
      const result = await saveCustomDomainAppLinks({
        id: domain.id,
        appLinks: fromDraft(draft),
      });
      if (result.success) {
        onSaved(result.data);
        setDraft(toDraft(result.data.appLinks));
        toast.success(t("saved"));
      } else {
        setError(result.error.message);
      }
    });

  const field = (
    key: keyof Draft,
    label: string,
    hint: string,
    placeholder: string,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Textarea
        aria-describedby={`${id}-${key}-hint`}
        className="qs-mono text-xs"
        disabled={isPending}
        id={`${id}-${key}`}
        onChange={(event) => set({ [key]: event.target.value })}
        placeholder={placeholder}
        rows={2}
        spellCheck={false}
        value={draft[key]}
      />
      <p className="text-muted-foreground text-xs" id={`${id}-${key}-hint`}>
        {hint}
      </p>
    </div>
  );

  const storeField = (
    key: "appStore" | "playStore",
    label: string,
    hint: string,
    placeholder: string,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        aria-describedby={`${id}-${key}-hint`}
        className="qs-mono text-xs"
        disabled={isPending}
        id={`${id}-${key}`}
        onChange={(event) => set({ [key]: event.target.value })}
        placeholder={placeholder}
        spellCheck={false}
        type="url"
        value={draft[key]}
      />
      <p className="text-muted-foreground text-xs" id={`${id}-${key}-hint`}>
        {hint}
      </p>
    </div>
  );

  const on = Boolean(domain.appLinks);
  return (
    <div className="border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{t("appLinks")}</p>
          <p className="text-muted-foreground text-xs">
            {on ? t("onSummary") : t("offSummary")}
          </p>
        </div>
        <Button
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          size="sm"
          type="button"
          variant="outline"
        >
          {open ? t("close") : on ? t("edit") : t("setUp")}
        </Button>
      </div>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground text-sm">
            {t.rich("whatHappens", {
              link: (chunks) => (
                <Link className="underline" href="/docs/app-links">
                  {chunks}
                </Link>
              ),
            })}
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-4">
              <p className="text-sm font-medium">iOS</p>
              {field(
                "appIds",
                t("appleAppIds"),
                t("appleAppIdsHint"),
                "ABCDE12345.com.example.app",
              )}
              {field("paths", t("paths"), t("pathsHint"), "/menu-*")}
              {storeField(
                "appStore",
                t("appStore"),
                t("appStoreHint"),
                "https://apps.apple.com/app/id123456789",
              )}
            </div>
            <div className="space-y-4">
              <p className="text-sm font-medium">Android</p>
              {field(
                "packages",
                t("packageNames"),
                t("packageNamesHint"),
                "com.example.app",
              )}
              {field(
                "fingerprints",
                t("fingerprints"),
                t("fingerprintsHint"),
                "14:6D:E9:83:…",
              )}
              {storeField(
                "playStore",
                t("playStore"),
                t("playStoreHint"),
                "https://play.google.com/store/apps/details?id=com.example.app",
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button disabled={isPending} onClick={save} size="sm" type="button">
              {t("save")}
            </Button>
          </div>
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
