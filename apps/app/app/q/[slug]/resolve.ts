import {
  database as db,
  landingPage,
  qrCode,
  readyArtDesign,
} from "@repo/database";
import { createRateLimiter, slidingWindow } from "@repo/rate-limit";
import { and, asc, eq, isNull } from "drizzle-orm";
import { after, type NextRequest } from "next/server";
import { lookupAppLinks } from "@/app/(app)/dashboard/domains/_lib/host-routing";
import { CUSTOM_DOMAIN_HEADER } from "@/app/(app)/dashboard/domains/_lib/hostname";
import { countAgeGate } from "@/lib/age-gate/counts";
import { ageGateUnavailablePage, asksUnavailable } from "@/lib/age-gate/screen";
import { storeFallbackUrl } from "@/lib/app-links/shared";
import { scanPagesIntlFor } from "@/lib/i18n/scan-pages";
import { isLinkPreviewBot } from "@/lib/link-preview/bots";
import { linkPreviewPage } from "@/lib/link-preview/page";
import { loadLinkPreview } from "@/lib/link-preview/server";
// NFC taps: `?nfc` on the short link marks the scan as a tap (lib/nfc/links.ts).
import { scanSourceOf } from "@/lib/nfc/links";
import { aliasCode } from "@/lib/path-alias-store";
import { readyArtHref } from "@/lib/ready-art/shared";
import {
  type RedirectCode,
  redirectCodeColumns,
  withAgeGateColumn,
} from "@/lib/redirect/code";
import {
  evaluateLifecycle,
  gateResponse,
  type LifecycleResult,
} from "@/lib/redirect/lifecycle";
import { endedPage } from "@/lib/redirect/pages";
import {
  type RoutingContext,
  resolveDestination,
} from "@/lib/redirect/routing";
import { getClientIp } from "@/lib/request-guards";
import {
  asksPreciseLocation,
  canAskPreciseLocation,
  isSecureRequest,
  locationCookie,
} from "@/lib/scan-location/server";
import { locationStepPage } from "@/lib/scan-location/step-page";
import { signLocationToken } from "@/lib/scan-location/token";
import {
  createScanId,
  isRecordableVisit,
  parseUserAgent,
  recordScan,
} from "@/lib/scans";
import { isValidSlug } from "@/lib/short-links";
import { slugWhere } from "@/lib/slug-claims";
import { type StatusPageKind, statusPage } from "./status-page";

// The redirect pipeline behind /q/<slug> (route.ts) and, on custom domains,
// GS1 Digital Links (app/gs1/[...path]/route.ts) and path aliases
// (app/path-alias/[...path]/route.ts): lookup → on/off checks → lifecycle →
// page or routing. All record scans the same way.

/**
 * Which code to open: a short link's slug, or on a custom domain a product
 * page's GTIN or a path alias (lib/path-aliases.ts).
 */
export type ShortLinkLookup =
  | { slug: string }
  | { gtin: string; domainId: string }
  | { alias: string; domainId: string };

/**
 * The code a GS1 Digital Link opens on a custom domain: a page code of a
 * product page with that GTIN on that domain. Publishing keeps a GTIN to
 * one page per domain; if two codes still match (a page with two codes),
 * an active one wins, then the oldest.
 */
async function findGtinCode(
  gtin: string,
  domainId: string,
): Promise<RedirectCode | null> {
  const rows = await withAgeGateColumn((gate) =>
    db
      .select({ ...redirectCodeColumns, ...gate })
      .from(qrCode)
      .innerJoin(landingPage, eq(landingPage.id, qrCode.pageId))
      .where(
        and(
          eq(qrCode.domainId, domainId),
          eq(qrCode.kind, "page"),
          eq(landingPage.gtin, gtin),
          isNull(qrCode.deletedAt),
        ),
      )
      .orderBy(asc(qrCode.createdAt))
      .limit(10),
  );
  return rows.find((row) => row.isActive && !row.archivedAt) ?? rows[0] ?? null;
}

/** The gallery page of the available ready-made design with this slug, if any. */
async function unclaimedDesignHref(slug: string): Promise<string | null> {
  try {
    const [design] = await db
      .select({ slug: readyArtDesign.slug })
      .from(readyArtDesign)
      .where(
        and(
          eq(readyArtDesign.slug, slug),
          eq(readyArtDesign.status, "available"),
        ),
      )
      .limit(1);
    return design ? readyArtHref(design.slug) : null;
  } catch {
    // The table may not exist yet; a missing code is a 404 either way.
    return null;
  }
}

// Generous enough for a venue full of people behind one IP; stops slug enumeration.
const ipLimiter = createRateLimiter({ limiter: slidingWindow(120, "10 s") });

async function isRateLimited(request: NextRequest): Promise<boolean> {
  const ip = getClientIp(request);
  if (ip === "unknown") return false;
  try {
    return !(await ipLimiter.limit(`q:ip:${ip}`)).success;
  } catch {
    // Never block scans because the limiter is down.
    return false;
  }
}

// Never 301: destinations change and browsers cache permanent redirects.
// 303 after a POST (gate form) so the browser follows with a GET.
function redirect(location: string, status: 302 | 303): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

/**
 * A status page in the scanner's language (Accept-Language). Only pages
 * look it up; redirects never wait on it.
 */
async function scanStatusPage(
  request: NextRequest,
  kind: StatusPageKind,
): Promise<Response> {
  return statusPage(kind, { intl: await scanPagesIntlFor(request) });
}

/**
 * The link that was shared, as the visitor sent it: on a custom domain the
 * rewrites (proxy.ts) added /q, /gs1 or /path-alias in front of its path.
 */
function sharedLinkUrl(request: NextRequest, onCustomDomain: boolean): string {
  const { pathname } = request.nextUrl;
  const path = onCustomDomain
    ? pathname.replace(/^\/(?:q|gs1|path-alias)(?=\/)/, "")
    : pathname;
  return `${sharedOrigin(request)}${path}`;
}

/**
 * The origin the visitor asked for. After proxy.ts rewrites a custom
 * domain's link, `nextUrl` may carry the app's own host, so the request's
 * host header (as forwarded) wins.
 */
function sharedOrigin(request: NextRequest): string {
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    request.nextUrl.host;
  const protocol =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    request.nextUrl.protocol.replace(/:$/, "");
  return `${protocol}://${host}`;
}

/**
 * On a custom domain with app links, the store page for a phone that doesn't
 * have the app (lib/app-links): it asked QRdx for the link, so nothing opened
 * it. Only for people, and only phones pay the (cached) settings lookup.
 * Null, also when the lookup fails: the destination.
 */
async function appStoreFallback(
  request: NextRequest,
  domainId: string,
): Promise<string | null> {
  if (!isRecordableVisit(request.headers)) return null;
  const { os } = parseUserAgent(request.headers.get("user-agent") ?? "");
  if (os !== "iOS" && os !== "Android") return null;
  try {
    const { pathname } = new URL(sharedLinkUrl(request, true));
    return storeFallbackUrl(await lookupAppLinks(domainId), {
      os,
      path: pathname,
    });
  } catch (error) {
    console.error("App store fallback failed:", error);
    return null;
  }
}

/** The destination's host without "www.", or null when it isn't a URL. */
function destinationHost(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/**
 * The owner's link preview, for a chat or social app's link-preview bot
 * (lib/link-preview): only for codes that redirect or ask for a password,
 * and only once a preview is set. A password-protected code's card names
 * nothing about where it goes. Null: the bot gets what everyone gets.
 * Only bots get as far as the preview's own query; people never wait on it.
 */
async function linkPreviewResponse(
  request: NextRequest,
  code: RedirectCode,
  lifecycle: LifecycleResult,
  onCustomDomain: boolean,
): Promise<Response | null> {
  if (request.method === "POST" || lifecycle.action === "ended") return null;
  if (!isLinkPreviewBot(request.headers.get("user-agent"))) return null;
  const preview = await loadLinkPreview(code.id);
  if (!preview) return null;
  const url = sharedLinkUrl(request, onCustomDomain);
  const shownHost =
    lifecycle.action === "allow" && code.kind === "redirect"
      ? destinationHost(code.destinationUrl)
      : null;
  return linkPreviewPage({
    preview,
    url,
    siteName: shownHost ?? new URL(url).host,
  });
}

/**
 * The redirect pipeline: lookup → on/off checks → lifecycle
 * (lib/redirect/lifecycle.ts) → page or routing (lib/redirect/routing.ts).
 */
export async function resolveShortLink(
  request: NextRequest,
  lookup: ShortLinkLookup,
  { record: wanted }: { record: boolean },
): Promise<Response> {
  if ("slug" in lookup && !isValidSlug(lookup.slug)) {
    return scanStatusPage(request, "not-found");
  }
  // The limiter runs alongside the lookup so scans don't wait on it.
  const limited = isRateLimited(request);
  // On a custom domain (set by proxy.ts) only that domain's codes resolve; the
  // default host resolves every shared-namespace slug (generated ones and
  // back-halves chosen on it), so links printed before a move keep working.
  // One indexed lookup either way.
  const customDomainId = request.headers.get(CUSTOM_DOMAIN_HEADER);
  let code: RedirectCode | null;
  try {
    if ("slug" in lookup) {
      const { slug } = lookup;
      // The age gate comes in the same query (lib/age-gate).
      [code = null] = await withAgeGateColumn((gate) =>
        db
          .select({ ...redirectCodeColumns, ...gate })
          .from(qrCode)
          .where(slugWhere(slug, customDomainId))
          .limit(1),
      );
    } else if ("alias" in lookup) {
      code = await aliasCode(lookup.alias, lookup.domainId);
    } else {
      code = await findGtinCode(lookup.gtin, lookup.domainId);
    }
  } catch (error) {
    console.error("Short link lookup failed:", error);
    return scanStatusPage(request, "unavailable");
  }

  if (await limited) {
    return scanStatusPage(request, "rate-limited");
  }
  if (!code) {
    // A ready-made art design nobody has claimed yet (someone scanned the
    // gallery's picture): its page in the gallery.
    if ("slug" in lookup && !customDomainId) {
      const design = await unclaimedDesignHref(lookup.slug);
      if (design) return redirect(new URL(design, request.url).toString(), 302);
    }
    return scanStatusPage(request, "not-found");
  }
  // Only the owner archiving or trashing, or an admin disabling, turns a code
  // off; plan changes never do.
  if (!code.isActive || code.archivedAt || code.deletedAt) {
    return scanStatusPage(request, "inactive");
  }

  let lifecycle: LifecycleResult;
  try {
    lifecycle = await evaluateLifecycle(code, request);
  } catch (error) {
    // Fail closed: a broken check must not skip a password gate.
    console.error("Short link lifecycle check failed:", error);
    return scanStatusPage(request, "unavailable");
  }

  // Chat and social apps' link-preview bots get the owner's card instead of
  // the redirect (never counted as scans: lib/scans.ts skips bots). People
  // go on below exactly as before, without an extra query.
  const previewResponse = await linkPreviewResponse(
    request,
    code,
    lifecycle,
    Boolean(customDomainId),
  );
  if (previewResponse) return previewResponse;

  // The age gate's "This content isn't available" (lib/age-gate/screen.ts),
  // after an under-age answer without the owner's own link: no scan, no
  // count. Only gated codes look at the parameter.
  const screenGate =
    lifecycle.action === "gate" && lifecycle.reason === "screen";
  if (screenGate && request.method !== "POST" && asksUnavailable(request)) {
    return ageGateUnavailablePage(code, await scanPagesIntlFor(request));
  }

  const now = new Date();
  const scanId = createScanId();
  // resolveDestination sets `variant`; the scan is recorded after the response.
  const routingContext: RoutingContext = { scanId, now };
  // A code frozen over a Free limit (lib/freeze) redirects and records its
  // scans exactly as any other: only editing it is frozen, and reading its
  // analytics needs an upgrade (lib/freeze/server.ts isAnalyticsLocked).
  // Precise location (lib/scan-location/server.ts): only codes whose owner
  // turned it on look any further (plan check, step page, cookie); every
  // other scan goes on exactly as before.
  const askLocation =
    wanted &&
    lifecycle.action === "allow" &&
    asksPreciseLocation(code.pixels) &&
    isRecordableVisit(request.headers) &&
    (await canAskPreciseLocation(code).catch((error) => {
      console.error("Precise location check failed:", error);
      return false;
    }));
  if (wanted) {
    const qrCodeId = code.id;
    // Runs after the response is sent, so scanning never waits on analytics.
    after(() =>
      recordScan(qrCodeId, request, {
        scanId,
        now,
        variant: routingContext.variant,
        source: scanSourceOf(request.nextUrl),
        locationAsked: askLocation,
      })
        // A recorded scan of a gated code saw the screen (lib/age-gate).
        .then((recorded) =>
          recorded && screenGate
            ? countAgeGate(qrCodeId, "shown", now)
            : undefined,
        )
        .catch((error) => {
          console.error("Failed to record scan:", error);
        }),
    );
  }

  if (lifecycle.action === "gate") {
    try {
      return await gateResponse(code, request, lifecycle.reason);
    } catch (error) {
      console.error("Short link gate failed:", error);
      return scanStatusPage(request, "unavailable");
    }
  }

  const status = request.method === "POST" ? 303 : 302;
  if (lifecycle.action === "ended") {
    return lifecycle.fallbackUrl
      ? redirect(lifecycle.fallbackUrl, status)
      : endedPage(lifecycle.reason, code.slug, await scanPagesIntlFor(request));
  }

  if (code.kind === "page") {
    // Relative, so the visitor stays on the host they scanned (custom domains too).
    const response = redirect(`/p/${encodeURIComponent(code.slug)}`, status);
    if (askLocation) {
      // The hosted page asks in-page and posts the answer with this token.
      response.headers.append(
        "Set-Cookie",
        locationCookie(signLocationToken(scanId, code.id, now), code.slug, {
          secure: isSecureRequest(request),
        }),
      );
    }
    return response;
  }

  let destination = code.destinationUrl;
  try {
    destination = await resolveDestination(code, request, routingContext);
  } catch (error) {
    // Fail open: a broken rule must never stop a code from redirecting.
    console.error("Short link routing failed:", error);
  }
  if (askLocation) {
    try {
      // "Share your location?", then the destination (Skip goes straight there).
      return locationStepPage({
        token: signLocationToken(scanId, code.id, now),
        next: destination,
        slug: code.slug,
        intl: await scanPagesIntlFor(request),
      });
    } catch (error) {
      console.error("Location step failed:", error);
    }
  }
  // A rule the owner wrote for this visitor wins over the domain's store link.
  if (customDomainId && !routingContext.ruleMatched) {
    destination =
      (await appStoreFallback(request, customDomainId)) ?? destination;
  }
  return redirect(destination, status);
}
