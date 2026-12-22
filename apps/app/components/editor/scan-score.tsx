"use client";

import { FinderTrace } from "@repo/design-system/components/loaders";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { cn } from "@repo/design-system/lib/utils";
import {
  TickCircle as CircleCheck,
  MinusCirlce as CircleMinus,
  CloseCircle as CircleX,
  ScanBarcode,
  Warning2,
} from "iconsax-reactjs";
import { useTranslations } from "next-intl";
import {
  getQRData,
  QUIET_ZONE_MIN,
  type ScanCheck,
  type ScanGrade,
  type ScanScoreResult,
} from "qrdx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { InfoHint } from "@/components/help/info-hint";
import { LocaleLink as Link } from "@/components/i18n/locale-link";
import { DEFAULT_QR_LOGO } from "@/lib/constants";
import { styleEngineOptions } from "@/lib/qr-design/engine-options";
import { getScanScoreOffPage } from "@/lib/scan-score/off-page";
import { SCAN_STUDY_URL } from "@/lib/scan-study";
import { soundEvent } from "@/lib/sound/emit";
import type { QRStyle } from "@/types/theme";

const SCORE_DEBOUNCE_MS = 700;

export function useGradeLabels(): Record<ScanGrade, string> {
  const t = useTranslations("editor.scanScore");
  return {
    great: t("grades.great"),
    ok: t("grades.ok"),
    risky: t("grades.risky"),
    fails: t("grades.fails"),
  };
}

export const GRADE_COLORS: Record<ScanGrade, string> = {
  great: "bg-emerald-500",
  ok: "bg-amber-400",
  risky: "bg-orange-500",
  fails: "bg-red-500",
};

/**
 * A warning: a caution about where the code goes, not a lower score. It may
 * be on a check that passed (it costs nothing) or one that failed.
 */
export const isScanWarning = (check: ScanCheck) => check.severity === "warning";

/**
 * Failed checks first (their fixes on top), then warnings, then passed, then
 * not checked.
 */
const checkOrder = (check: ScanCheck) => {
  if (isScanWarning(check)) return 1;
  if (check.passed) return check.skipped ? 3 : 2;
  return 0;
};

/**
 * Checks whose warning links to the scan study, which measured them: how
 * much of a code a logo can cover, and how much contrast scanners need.
 */
const STUDY_CHECKS: ReadonlySet<string> = new Set(["logo", "contrast"]);

/** A one-click fix shown under a check's own fix, by the check's id. */
export interface ScanCheckAction {
  label: string;
  onClick: () => void;
}

export function ScanCheckList({
  checks,
  actions,
}: {
  checks: ScanCheck[];
  actions?: Partial<Record<string, ScanCheckAction>>;
}) {
  const t = useTranslations("editor.scanScore");
  const sorted = [...checks].sort((a, b) => checkOrder(a) - checkOrder(b));
  return (
    <ul className="space-y-2.5">
      {sorted.map((check) => {
        const flagged = !check.passed || isScanWarning(check);
        const action = flagged ? actions?.[check.id] : undefined;
        return (
          <li className="flex gap-2 text-sm" key={check.id}>
            {isScanWarning(check) ? (
              <Warning2
                aria-label={t("warning")}
                className="mt-0.5 size-4 shrink-0 text-amber-500"
                variant="Bold"
              />
            ) : check.skipped ? (
              // Couldn't be checked: neither a pass nor a problem.
              <CircleMinus
                aria-label={t("notChecked")}
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                variant="Bold"
              />
            ) : check.passed ? (
              <CircleCheck
                className="mt-0.5 size-4 shrink-0 text-emerald-500"
                variant="Bold"
              />
            ) : (
              <CircleX
                className="mt-0.5 size-4 shrink-0 text-red-500"
                variant="Bold"
              />
            )}
            <div className="min-w-0">
              <p
                className={cn(
                  "leading-snug",
                  check.skipped && "text-muted-foreground",
                )}
              >
                {check.message}
              </p>
              {flagged && check.fix && (
                <p className="text-muted-foreground mt-0.5 text-xs leading-snug">
                  {check.fix}
                </p>
              )}
              {flagged && STUDY_CHECKS.has(check.id) && (
                // A new tab: the design stays as it is in this one.
                <a
                  className="text-foreground mt-0.5 inline-block text-xs underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
                  href={SCAN_STUDY_URL}
                  rel="noopener"
                  target="_blank"
                >
                  {t("whyStudy")}
                </a>
              )}
              {action && (
                <Button
                  className="mt-2"
                  onClick={action.onClick}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {action.label}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

interface ScanScoreBadgeProps {
  style: Partial<QRStyle>;
  value: string;
  className?: string;
  /** Each finished score for the current design (e.g. to warn before saving) */
  onResult?: (result: ScanScoreResult) => void;
  /**
   * Opens the photo check for this design. Where it's set (the playground,
   * which mounts PhotoScanDialog), the popover's main action is "Check a
   * photo of the print"; elsewhere it links to the scan checker page.
   */
  onCheckPhoto?: () => void;
  /**
   * Applies a check's one-click fix to the design (the quiet zone warning's
   * "Add a 2-module margin"). Without it the checks show their fixes only.
   */
  onStyleChange?: (change: Partial<QRStyle>) => void;
}

/** What the preview renders for a design: the props a scan check reads. */
export function scanScoreProps(style: QRStyle, value: string) {
  return {
    ...getQRData({
      value,
      fgColor: style.fgColor,
      bgColor: style.bgColor,
      eyeColor: style.eyeColor,
      dotColor: style.dotColor,
      bodyPattern: style.bodyPattern,
      hideLogo: !style.showLogo,
      logo: style.customLogo ?? DEFAULT_QR_LOGO,
      level: style.level,
      margin: style.margin,
      ...styleEngineOptions(style, value),
    }),
    level: style.level,
    cornerEyePattern: style.cornerEyePattern,
    cornerEyeDotPattern: style.cornerEyeDotPattern,
    frame: style.frame,
    margin: style.margin,
    art: style.art,
  };
}

/**
 * "Scan score 92 · Great" badge for the editor preview. Shows a spinner until
 * the first score for the current content is ready; while a style change is
 * re-checked, the previous score stays visible (dimmed) next to a spinner.
 */
export function ScanScoreBadge({
  style,
  value,
  className,
  onResult,
  onCheckPhoto,
  onStyleChange,
}: ScanScoreBadgeProps) {
  const gradeLabels = useGradeLabels();
  const t = useTranslations("editor.scanScore");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [scored, setScored] = useState<{
    key: string;
    value: string;
    result: ScanScoreResult;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  // Last pass/fail (score >= 75); a cue plays only when a change crosses it.
  const passed = useRef<boolean | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const lastWidth = useRef<number | null>(null);
  /** The label animates in only when it changes, not on first show. */
  const labelChanged = useRef(false);

  const qrProps = useMemo(() => scanScoreProps(style, value), [value, style]);
  const propsKey = JSON.stringify(qrProps);
  const reportResult = useRef(onResult);
  useEffect(() => {
    reportResult.current = onResult;
  });

  useEffect(() => {
    if (!value.trim()) {
      return;
    }
    const controller = new AbortController();
    setFailed(false);
    const timer = setTimeout(() => {
      getScanScoreOffPage(JSON.parse(propsKey), { signal: controller.signal })
        .then((score) => {
          if (!controller.signal.aborted) {
            setScored({ key: propsKey, value, result: score });
            reportResult.current?.(score);
            const pass = score.score >= 75;
            if (passed.current !== null && passed.current !== pass) {
              soundEvent(pass ? "good" : "low");
            }
            passed.current = pass;
          }
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            console.error("Scan score failed:", error);
            setFailed(true);
          }
        });
    }, SCORE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [propsKey, value]);

  // A score for different content is never shown; a style change keeps the
  // last score (dimmed) until the new one lands.
  const result = scored && scored.value === value ? scored.result : null;
  const checking = !failed && scored?.key !== propsKey;
  const hidden = failed && !result;
  // A warning shows on the badge too, so it's seen without opening the
  // checks; the score and grade stay as they are.
  const warned = Boolean(result?.checks.some(isScanWarning));
  const state = result
    ? `${result.score}-${result.grade}${warned ? "-warned" : ""}`
    : "checking";
  const actions: Partial<Record<string, ScanCheckAction>> | undefined =
    onStyleChange && {
      "quiet-zone": {
        label: t("addAMargin", { modules: QUIET_ZONE_MIN }),
        onClick: () => onStyleChange({ margin: QUIET_ZONE_MIN }),
      },
    };

  // The pill eases to its new width when the label changes (Web Animations,
  // measured before paint); none with reduced motion.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the label changes
  useLayoutEffect(() => {
    const element = button.current;
    if (!element) {
      lastWidth.current = null;
      return;
    }
    const width = element.getBoundingClientRect().width;
    const previous = lastWidth.current;
    lastWidth.current = width;
    labelChanged.current = true;
    if (previous === null) return;
    if (
      Math.abs(previous - width) < 0.5 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    element.animate([{ width: `${previous}px` }, { width: `${width}px` }], {
      duration: 250,
      easing: "cubic-bezier(.32,.72,0,1)",
    });
  }, [state, hidden]);

  if (hidden) {
    return null;
  }

  return (
    <Popover onOpenChange={setPopoverOpen} open={popoverOpen}>
      <PopoverTrigger asChild>
        <button
          ref={button}
          aria-busy={checking}
          // The preview's phone sheet stops above it (part-inline/part-sheet.tsx)
          data-scan-score-badge=""
          aria-label={
            result
              ? t(
                  warned
                    ? "scanScoreScoreValueWarningShow"
                    : "scanScoreScoreValueShow",
                  {
                    score: result.score,
                    value: gradeLabels[result.grade],
                  },
                )
              : t("checkingScanScore")
          }
          className={cn(
            "bg-background/90 hover:bg-muted inline-flex h-8 items-center gap-2 overflow-hidden rounded-full border px-3 text-xs font-medium whitespace-nowrap shadow-sm backdrop-blur transition-colors",
            className,
          )}
          type="button"
        >
          <span className="relative grid size-3.5 shrink-0 place-items-center">
            {checking ? (
              <FinderTrace
                aria-hidden
                className="text-muted-foreground size-3.5"
              />
            ) : result ? (
              <span
                className={cn(
                  "size-2 rounded-full",
                  GRADE_COLORS[result.grade],
                )}
              />
            ) : null}
          </span>
          <span
            className={cn(
              "tabular-nums transition-opacity",
              checking && result && "opacity-60",
              labelChanged.current &&
                "animate-in fade-in-0 slide-in-from-bottom-1 blur-in-2 duration-200 ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:animate-none",
            )}
            key={state}
          >
            {result
              ? t("scanScoreScoreValue", {
                  score: result.score,
                  value: gradeLabels[result.grade],
                })
              : t("checkingScan")}
          </span>
          {warned && (
            <Warning2
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 text-amber-500 transition-opacity",
                checking && "opacity-60",
              )}
              variant="Bold"
            />
          )}
        </button>
      </PopoverTrigger>
      {/* Scrolls when the screen is short (a phone's preview), so the photo
          check button stays reachable. Above the code builder's dialog
          (z-[99]), which shows this badge too. */}
      <PopoverContent
        align="center"
        className="z-[120] max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto"
        collisionPadding={8}
        side="top"
      >
        <div className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h3 className="text-sm font-semibold">
              {t("willItScan")} <InfoHint id="scan-score" side="right" />
            </h3>
            {result && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {result.score}/100 · {gradeLabels[result.grade]}
              </span>
            )}
          </div>
          {result ? (
            <ScanCheckList actions={actions} checks={result.checks} />
          ) : (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <FinderTrace aria-hidden className="size-4" />
              {t("decodingYourDesignAtA")}
            </p>
          )}
          <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">
            {t("simulatedInYourBrowserWith")}{" "}
            <Link
              className="text-foreground font-medium underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
              href="/tools/scan-checker"
            >
              {onCheckPhoto ? t("fullScanChecker") : t("checkAPrintedCode")}
            </Link>
          </p>
          {onCheckPhoto && (
            <Button
              className="w-full"
              onClick={() => {
                setPopoverOpen(false);
                onCheckPhoto();
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <ScanBarcode className="size-4" />
              {t("checkAPhotoOfThe")}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
