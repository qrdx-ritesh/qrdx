"use client";

import { track } from "@repo/analytics";
import { authClient } from "@repo/auth/client";
import { toast } from "@repo/design-system";
import { Tick } from "@repo/design-system/components/icons";
import { ModuleOrbit } from "@repo/design-system/components/loaders";
import { Button } from "@repo/design-system/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { ArrowRight, Copy, Flash } from "iconsax-reactjs";
import { useLocale, useTranslations } from "next-intl";
import { getPrint3DGrid } from "qrdx";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  choiceItemClass,
  DynamicHeldCard,
  heldFor,
  type LinkedDynamicCode,
  makeDynamic,
  PlaygroundLimitCard,
  styleForCode,
  useHeldDynamicStore,
} from "@/components/editor/dynamic-link-toggle";
import {
  claimDynamicResume,
  shouldResumeDynamic,
  signInToMakeDynamic,
} from "@/components/editor/dynamic-resume";
import { emitSound } from "@/components/editor/sound";
import { LocaleLink as Link } from "@/components/i18n/locale-link";
import { markProgrammaticQrContent } from "@/lib/analytics/react";
import { usePostLoginAction } from "@/lib/hooks/use-post-login-action";
import {
  type DynamicPlan,
  dynamicPlanFor,
  hasTypeDynamic,
  isPageContentType,
  type PageContentType,
} from "@/lib/playground-dynamic";
import { SHORT_LINK_BASE, SLUG_LENGTH } from "@/lib/short-links";
import {
  createDynamicPage,
  updateDynamicCode,
} from "@/lib/widget-routes/client";
import { dashboardEntry } from "@/lib/workspace-paths";
import { useAuthStore } from "@/store/auth-store";
import { useQREditorStore } from "@/store/editor-store";
import { useGetProDialogStore } from "@/store/get-pro-dialog-store";
import type { ContentType, QRContentConfig } from "@/types/qr-content";
import { encodeQRContent } from "@/utils/qr-content-encoder";

export type TypeDynamicLink = LinkedDynamicCode & {
  /** The plan's fingerprint when linked or last pointed (see DynamicPlan) */
  source: string;
  /** Set when the code opens a hosted page made from the form */
  pageId?: string;
};

interface TypeDynamicStore {
  links: Partial<Record<ContentType, TypeDynamicLink>>;
  link: (type: ContentType, code: TypeDynamicLink) => void;
  unlink: (type: ContentType) => void;
}

/**
 * The dynamic code each content type's form is bound to. Apart from the
 * website form's (useDynamicLinkStore), which the builder also writes to.
 */
export const useTypeDynamicStore = create<TypeDynamicStore>()(
  persist(
    (set) => ({
      links: {},
      link: (type, code) =>
        set((state) => ({ links: { ...state.links, [type]: code } })),
      unlink: (type) =>
        set((state) => {
          const { [type]: _removed, ...links } = state.links;
          return { links };
        }),
    }),
    { name: "type-dynamic-link-storage" },
  ),
);

const PAGE_NOTES = {
  vcard: "contactPageNote",
  wifi: "wifiPageNote",
  "calendar-event": "eventPageNote",
} as const satisfies Record<PageContentType, string>;

/** Modules on a side of the code that would encode `value`. */
function gridSize(
  value: string,
  level: Parameters<typeof getPrint3DGrid>[0]["level"],
) {
  try {
    const { modules, quietZone } = getPrint3DGrid({ value, level });
    return modules.length - 2 * quietZone;
  } catch {
    return null;
  }
}

/** How much smaller the grid gets with a short link, when it does. */
function useFewerSquares(staticValue: string) {
  const level = useQREditorStore((state) => state.themeState.styles.level);
  return useMemo(() => {
    if (!staticValue) return null;
    const current = gridSize(staticValue, level);
    const dynamic = gridSize(
      `${SHORT_LINK_BASE}/${"a".repeat(SLUG_LENGTH)}`,
      level,
    );
    return current && dynamic && dynamic < current
      ? { current, dynamic }
      : null;
  }, [staticValue, level]);
}

/** The payload for the stored fields; "" while they're only half there. */
function staticValueOf(config: QRContentConfig | undefined): string {
  if (!config) return "";
  try {
    return encodeQRContent(config);
  } catch {
    return "";
  }
}

type Failure = { message: string; invite?: true; page: boolean };

/**
 * Static or Dynamic for the types besides a website address. Dynamic makes a
 * redirect to the address, or a hosted page from the fields (see
 * lib/playground-dynamic), in the current design, and encodes its short link.
 */
export function TypeDynamicToggle() {
  const contentType = useQREditorStore((state) => state.contentType);
  if (!hasTypeDynamic(contentType)) return null;
  return <Toggle contentType={contentType} key={contentType} />;
}

function Toggle({ contentType }: { contentType: ContentType }) {
  const t = useTranslations("editor.dynamicLinkToggle");
  const locale = useLocale();
  const { data: session, isPending: isSessionPending } =
    authClient.useSession();
  const userId = session?.user?.id ?? null;

  const config = useQREditorStore((state) => state.contentConfigs[contentType]);
  const value = useQREditorStore((state) => state.value);
  const setValue = useQREditorStore((state) => state.setValue);
  const code = useTypeDynamicStore((state) => state.links[contentType]);
  const link = useTypeDynamicStore((state) => state.link);
  const unlink = useTypeDynamicStore((state) => state.unlink);
  const heldCode = useHeldDynamicStore((state) => state.code);
  const setHeld = useHeldDynamicStore((state) => state.hold);
  const openAuthDialog = useAuthStore((state) => state.openAuthDialog);
  const openGetProDialog = useGetProDialogStore(
    (state) => state.openGetProDialog,
  );

  const [isPending, startTransition] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [resume, setResume] = useState<unknown>(null);
  const [copied, setCopied] = useState(false);
  const [designSaved, setDesignSaved] = useState(false);

  const plan = useMemo(
    () => dynamicPlanFor(contentType, config),
    [contentType, config],
  );
  // What the static code holds: restored when switching back.
  const encoded = useMemo(() => staticValueOf(config), [config]);
  const linked =
    code && (isSessionPending || code.userId === userId) ? code : null;
  // What a resumed pick is matched on, and what a held code is keyed by.
  const target = plan?.source ?? null;
  const held = linked ? null : heldFor(heldCode, userId, target);
  const changed = Boolean(linked && plan && plan.source !== linked.source);
  const fewerSquares = useFewerSquares(linked ? "" : encoded);
  const enterprise =
    config?.type === "wifi" && config.encryption === "WPA2-EAP";

  // Signed out or another account: forget the link, show the form's content.
  useEffect(() => {
    if (isSessionPending || !code || code.userId === userId) return;
    unlink(contentType);
    if (useQREditorStore.getState().value === code.shortLink) {
      setValue(encoded);
    }
  }, [isSessionPending, code, userId, unlink, contentType, setValue, encoded]);

  // The form rewrites the value as you type; put the short link back.
  useLayoutEffect(() => {
    if (linked && value !== linked.shortLink) {
      markProgrammaticQrContent(linked.shortLink);
      setValue(linked.shortLink);
    }
  }, [linked, value, setValue]);

  const bind = (next: TypeDynamicLink) => {
    link(contentType, next);
    // The short link isn't a code the visitor typed: no qr_generated.
    markProgrammaticQrContent(next.shortLink);
    setValue(next.shortLink);
    emitSound("success");
    track("dynamic_code_created", { source: "playground" });
  };

  const create = async (made: DynamicPlan, owner: string) => {
    const styles = useQREditorStore.getState().themeState.styles;
    if (made.kind === "redirect") {
      const outcome = await makeDynamic({
        destination: made.destination,
        styles,
        userId: owner,
        locale,
      });
      if (outcome.kind === "limit") {
        setFailure({ ...outcome, page: false });
      } else if (outcome.kind === "signin") {
        signInToMakeDynamic(openAuthDialog, made.source);
      } else if (outcome.kind === "error") {
        toast.error(outcome.message);
      } else if (outcome.kind === "held") {
        setHeld(outcome.code);
      } else {
        bind({ ...outcome.code, source: made.source });
        toast.success(t("yourQrCodeIsNow"), {
          description: outcome.trimmed
            ? t("changeWhereItPointsAt")
            : t("changeWhereItPointsAt2"),
        });
      }
      return;
    }

    const { style, trimmed } = styleForCode(styles);
    const result = await createDynamicPage(
      { ...made.page, style },
      locale,
    ).catch(() => null);
    if (!result) {
      toast.error(t("couldntReachQrdx"));
      return;
    }
    if (!result.success) {
      if (result.error.code === "LIMIT_REACHED") {
        setFailure({ message: result.error.message, page: true });
      } else if (result.error.code === "UNAUTHORIZED") {
        signInToMakeDynamic(openAuthDialog, made.source);
      } else {
        toast.error(result.error.message);
      }
      return;
    }
    const next = {
      id: result.data.id,
      shortLink: result.data.shortLink,
      destinationUrl: result.data.destinationUrl,
      userId: owner,
      pageId: result.data.pageId,
      source: made.source,
    };
    if (result.data.status === "disabled") {
      // Held codes are matched on the form's fingerprint here.
      setHeld({ ...next, destinationUrl: made.source });
      return;
    }
    bind(next);
    toast.success(t("yourPageIsLive"), {
      description: trimmed ? t("yourLogoWasTooLarge") : t("editThePageAnyTime"),
    });
  };

  const enable = () => {
    if (!plan || held || linked) return;
    if (!userId) {
      signInToMakeDynamic(openAuthDialog, plan.source);
      return;
    }
    setFailure(null);
    setHeld(null);
    startTransition(() => create(plan, userId));
  };

  // Back from sign-in with a pending "Dynamic" pick.
  usePostLoginAction(
    "MAKE_DYNAMIC",
    useCallback((data?: unknown) => setResume(data ?? null), []),
  );
  const runResume = useEffectEvent(() => {
    const intent = resume;
    setResume(null);
    if (linked) return;
    if (!shouldResumeDynamic(intent, target)) {
      toast(t("resumeDroppedTitle"), { description: t("resumeDroppedBody") });
      return;
    }
    if (claimDynamicResume(intent)) enable();
  });
  useEffect(() => {
    if (resume && userId) runResume();
  }, [resume, userId]);

  const disable = () => {
    unlink(contentType);
    setValue(encoded);
    toast(t("backToStatic"), { description: t("codeHoldsDetails") });
  };

  const update = (patch: "destination" | "design") => {
    if (!linked) return;
    const destination =
      patch === "destination" && plan?.kind === "redirect"
        ? plan.destination
        : null;
    startTransition(async () => {
      const result = await updateDynamicCode(
        destination
          ? { id: linked.id, destinationUrl: destination }
          : {
              id: linked.id,
              style: styleForCode(useQREditorStore.getState().themeState.styles)
                .style,
            },
        locale,
      ).catch(() => null);
      if (!result?.success) {
        if (result?.error.code === "NOT_FOUND") {
          unlink(contentType);
          setValue(encoded);
          toast.error(t("thisDynamicCodeIsNo"));
        } else {
          toast.error(result?.error.message ?? t("couldntReachQrdx"));
        }
        return;
      }
      emitSound("apply");
      if (!destination) {
        setDesignSaved(true);
        setTimeout(() => setDesignSaved(false), 2500);
        toast.success(t("designSavedToTheCode"));
        return;
      }
      link(contentType, {
        ...linked,
        destinationUrl: result.data.destinationUrl,
        source: destination,
      });
      if (result.data.status === "disabled") {
        toast.warning(t("updateSwitchedOffTitle"), {
          description: t("updateSwitchedOffBody"),
        });
        return;
      }
      toast.success(t("destinationUpdated"), {
        description: result.data.paused
          ? t("updatePausedBody")
          : t("printedCopiesOfThisCode"),
      });
    });
  };

  const copyShortLink = async () => {
    if (!linked) return;
    try {
      await navigator.clipboard.writeText(linked.shortLink);
      setCopied(true);
      emitSound("copy");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("couldntCopyTheShortLink"));
    }
  };

  const pageNote = isPageContentType(contentType)
    ? t(PAGE_NOTES[contentType])
    : null;

  return (
    <section aria-label={t("staticOrDynamicQrCode")} className="space-y-3">
      <ToggleGroup
        aria-label={t("staticOrDynamicQrCode")}
        className="grid w-full grid-cols-2 gap-2"
        onValueChange={(next) => {
          if (next === "dynamic" && !linked) enable();
          if (next === "static" && linked) disable();
        }}
        spacing={2}
        type="single"
        value={linked ? "dynamic" : "static"}
      >
        <ToggleGroupItem
          className={choiceItemClass}
          disabled={isPending}
          value="static"
        >
          <span className="text-sm font-medium">{t("static")}</span>
          <span className="text-muted-foreground text-xs font-normal">
            {t("fixedOncePrinted")}
          </span>
        </ToggleGroupItem>
        <ToggleGroupItem
          className={choiceItemClass}
          disabled={
            isPending ||
            (!linked && (isSessionPending || !plan || held !== null))
          }
          value="dynamic"
        >
          <span className="flex items-center gap-1.5 text-sm font-medium">
            {isPending && !linked ? (
              <ModuleOrbit aria-hidden className="size-3.5" />
            ) : (
              <Flash
                className="size-3.5"
                variant={linked ? "Bold" : "Linear"}
              />
            )}
            {t("dynamic")}
          </span>
          <span className="text-muted-foreground text-xs font-normal">
            {t("editLaterCountScans")}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>

      {!linked && (
        <div className="text-muted-foreground space-y-1 text-xs text-pretty">
          {enterprise && <p>{t("enterpriseWifiStatic")}</p>}
          {!(plan || enterprise) && <p>{t("fillFormFirst")}</p>}
          {pageNote && !enterprise && <p>{pageNote}</p>}
          {plan && fewerSquares && <p>{t("fewerSquares", fewerSquares)}</p>}
          {!(isSessionPending || userId) && <p>{t("signedOutNote")}</p>}
        </div>
      )}

      {failure && !linked && !failure.page && (
        <PlaygroundLimitCard
          invite={failure.invite}
          message={failure.message}
          onPreviewStarted={() => setFailure(null)}
          onUpgrade={openGetProDialog}
        />
      )}
      {failure && !linked && failure.page && (
        <div className="space-y-2 text-xs" role="status">
          <p>{failure.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={openGetProDialog} size="sm">
              {t("upgradeToPro")}
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={dashboardEntry("pages")}>{t("managePages")}</Link>
            </Button>
          </div>
        </div>
      )}

      {held && <DynamicHeldCard codeId={held.id} />}

      {linked && (
        <div className="space-y-3">
          <div className="bg-background flex h-9 min-w-0 items-center gap-2 rounded-full border pe-1 ps-3.5 shadow-xs">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">
              {linked.shortLink.replace(/^https?:\/\//, "")}
            </code>
            <Button
              aria-label={copied ? t("shortLinkCopied") : t("copyShortLink")}
              className="text-muted-foreground hover:text-foreground"
              onClick={copyShortLink}
              size="icon-sm"
              variant="ghost"
            >
              {copied ? (
                <Tick className="size-4" />
              ) : (
                <Copy className="size-4" />
              )}
            </Button>
          </div>

          {changed && (
            <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              {linked.pageId ? (
                <p className="text-pretty">{t("pageKeepsOldDetails")}</p>
              ) : (
                <>
                  <p className="text-pretty">
                    {t.rich("printedCodesStillOpenDestinationurl", {
                      destinationUrl: linked.destinationUrl,
                      span: (chunks) => (
                        <span className="font-medium break-all">{chunks}</span>
                      ),
                    })}
                  </p>
                  <Button
                    disabled={isPending}
                    onClick={() => update("destination")}
                    size="sm"
                    variant="outline"
                  >
                    {t("pointItToTheNew")}
                  </Button>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button
              disabled={isPending}
              onClick={() => update("design")}
              size="sm"
              variant="outline"
            >
              {designSaved && <Tick />}
              {designSaved ? t("designSaved") : t("saveDesignToCode")}
            </Button>
            {linked.pageId && (
              <Button asChild size="sm" variant="outline">
                <Link href={dashboardEntry(`pages/${linked.pageId}`)}>
                  {t("editPage")}
                </Link>
              </Button>
            )}
          </div>
          <Button asChild className="-ms-2.5" size="sm" variant="ghost">
            <Link href={dashboardEntry(`codes/${linked.id}`)}>
              {t("scansSettings")}
              <ArrowRight className="rtl:-scale-x-100" />
            </Link>
          </Button>
        </div>
      )}
    </section>
  );
}
