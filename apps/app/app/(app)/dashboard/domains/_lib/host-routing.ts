import { customDomain, database as db } from "@repo/database";
import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import {
  APPLE_APP_SITE_ASSOCIATION_PATH,
  ASSET_LINKS_PATH,
  appleAppSiteAssociation,
  assetLinks,
  parseAppLinks,
} from "@/lib/app-links/shared";
import { GS1_PATH } from "@/lib/gs1/digital-link";
import { baseUrl } from "@/lib/metadata";
import { NFC_PARAM } from "@/lib/nfc/links";
import { domainHasAliases } from "@/lib/path-alias-store";
import { aliasPathOf } from "@/lib/path-aliases";
import { isValidSlug } from "@/lib/short-links";
import {
  CUSTOM_DOMAIN_HEADER,
  isPlatformHostname,
  requestHostname,
} from "./hostname";

// Used by proxy.ts: requests on a customer's domain only ever reach short links
// and the hosted pages they open.

interface CustomHost {
  id: string;
  verified: boolean;
}

/**
 * Client-branded stats pages and their preview image (agency tools,
 * Business): served on the domain they're assigned to, tagged with its id;
 * lib/public-stats.ts serves nothing else there.
 */
const STATS_PATH = /^\/stats\/[A-Za-z0-9_-]{32}(?:\/og)?\/?$/;

/** The only API routes served on custom domains (tagged with the domain id). */
const PAGE_API_PATH =
  /^\/api\/(?:events\/?|scan-location\/?|(?:forms|vcard|calendar|wallet\/(?:apple|google))\/[^/]+\/?)$/;

const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 1000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

function remember<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T) {
  const now = Date.now();
  if (cache.size >= CACHE_MAX_ENTRIES) {
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(entryKey);
    }
    // Still full: drop the oldest entry (Map keeps insertion order).
    const oldest = cache.keys().next().value;
    if (cache.size >= CACHE_MAX_ENTRIES && oldest) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

/** `load`, cached per instance for about a minute, one query at a time per key. */
function cachedLookup<T>(
  load: (key: string) => Promise<T>,
): (key: string) => Promise<T> {
  const cache = new Map<string, CacheEntry<T>>();
  const inflight = new Map<string, Promise<T>>();
  return (key) => {
    const cached = cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.value);
    }
    let pending = inflight.get(key);
    if (!pending) {
      pending = load(key)
        .then((value) => {
          remember(cache, key, value);
          return value;
        })
        .finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    return pending;
  };
}

/**
 * The custom_domain row for a host (so a newly verified or removed domain
 * takes effect within ~60s).
 */
const lookupCustomHost = cachedLookup(async (hostname) => {
  const [row] = await db
    .select({ id: customDomain.id, verified: customDomain.verified })
    .from(customDomain)
    .where(eq(customDomain.hostname, hostname))
    .limit(1);
  return (row ?? null) as CustomHost | null;
});

/**
 * A domain's app links by domain id (custom_domain.app_links), cached like
 * the host itself. Its own query, so the host lookup every short link waits
 * on never reads the column.
 */
export const lookupAppLinks = cachedLookup(async (domainId) => {
  const [row] = await db
    .select({ appLinks: customDomain.appLinks })
    .from(customDomain)
    .where(eq(customDomain.id, domainId))
    .limit(1);
  return parseAppLinks(row?.appLinks ?? null);
});

/**
 * /.well-known/apple-app-site-association or /.well-known/assetlinks.json
 * from the domain's app links: JSON, no redirect, 404 when that platform
 * has no app set (or the lookup failed).
 */
async function appLinksFile(domainId: string, pathname: string) {
  let body: unknown = null;
  try {
    const links = await lookupAppLinks(domainId);
    body =
      pathname === ASSET_LINKS_PATH
        ? assetLinks(links)
        : appleAppSiteAssociation(links);
  } catch (error) {
    console.error("App links lookup failed:", error);
  }
  if (!body) {
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
    });
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // Apple and Google cache it on their side for longer anyway.
      "Cache-Control": "public, max-age=300",
      "X-Robots-Tag": "noindex",
    },
  });
}

/**
 * Whether a domain has path aliases, by domain id (a domain's first alias
 * answers within ~60s). Domains without any never look one up.
 */
const lookupHasAliases = cachedLookup(domainHasAliases);

/** Internal route that opens a path alias's code (app/path-alias/[...path]). */
const ALIAS_ROUTE = "/path-alias";

/** Whether to look up path aliases on a domain; a failed check means no. */
async function hasAliases(domainId: string): Promise<boolean> {
  try {
    return await lookupHasAliases(domainId);
  } catch (error) {
    console.error("Path alias check failed:", error);
    return false;
  }
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ] as string,
  );

/** Tiny self-contained page (no scripts, no app assets) for a custom domain. */
function hostPage(status: number, title: string, message: string): Response {
  const origin = baseUrl.origin;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fafafa;--fg:#0a0a0a;--muted:#737373;--card:#fff;--border:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--bg:#0a0a0a;--fg:#fafafa;--muted:#a3a3a3;--card:#171717;--border:#262626}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);color:var(--fg);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:420px;width:100%;text-align:center;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:40px 28px}
img{width:40px;height:40px}
h1{font-size:20px;line-height:1.3;margin:20px 0 8px;overflow-wrap:anywhere}
p{margin:0;color:var(--muted);font-size:15px;line-height:1.5}
a{display:inline-block;margin-top:28px;color:var(--fg);font-size:14px;font-weight:600;text-decoration:none;border:1px solid var(--border);border-radius:9999px;padding:8px 16px}
</style>
</head>
<body>
<main>
<img src="${origin}/logo-mark.svg" alt="QRdx">
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
<a href="${origin}/">Make your own QR code with QRdx</a>
</main>
</body>
</html>`;

  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Content-Security-Policy": `default-src 'none'; img-src ${origin}; style-src 'unsafe-inline'`,
    },
  });
}

/**
 * Routing for requests on a customer's domain. Returns null for QRdx's own
 * hosts and unknown hosts, which continue through the normal app.
 * Verified domains: `/<slug>` → `/q/<slug>` and `/p/<slug>` → `/p/<slug>`
 * (both tagged with the domain id), `/api/forms/<id>`, `/api/events`,
 * `/api/scan-location`, `/api/vcard/<slug>`, `/api/calendar/<slug>`, `/api/wallet/…` pass
 * through (tagged too), GS1 Digital Links `/01/<GTIN>/...` →
 * `/gs1/01/<GTIN>/...` (tagged; the product page with that GTIN on this
 * domain), `/stats/<token>` and its `/og` image pass through (tagged; only
 * shares assigned to this domain answer), `/` → a small page, path aliases
 * (lib/path-aliases.ts: another provider's links kept on the domain, such as
 * `/r/abc`) → `/path-alias/<path>` (tagged) on domains that have any,
 * everything else 404. `/p/<slug>` aliases are answered by the hosted page
 * route when no hosted page has that back-half.
 * Pending domains serve nothing.
 */
export async function routeCustomDomain(
  request: NextRequest,
): Promise<Response | null> {
  const hostname = requestHostname(request.headers.get("host"));
  if (!hostname || isPlatformHostname(hostname)) return null;

  let host: CustomHost | null;
  try {
    host = await lookupCustomHost(hostname);
  } catch (error) {
    console.error("Custom domain lookup failed:", error);
    return null;
  }
  if (!host) return null;

  const { pathname } = request.nextUrl;
  if (!host.verified) {
    return hostPage(
      404,
      "This domain isn't connected yet",
      `${hostname} is still being set up for QR codes.`,
    );
  }
  if (pathname === "/") {
    return hostPage(
      200,
      hostname,
      "This domain hosts QR code links. Scan a QR code to open its page.",
    );
  }

  // App links (iOS Universal Links, Android App Links) for the domain's apps.
  if (
    pathname === APPLE_APP_SITE_ASSOCIATION_PATH ||
    pathname === ASSET_LINKS_PATH
  ) {
    return appLinksFile(host.id, pathname);
  }

  // Endpoints hosted pages call same-origin (forms, events, vCard, .ics).
  if (PAGE_API_PATH.test(pathname)) {
    const headers = new Headers(request.headers);
    headers.set(CUSTOM_DOMAIN_HEADER, host.id);
    return NextResponse.next({ request: { headers } });
  }

  // Shared stats pages (agency tools): the token decides, on this domain only.
  if (STATS_PATH.test(pathname)) {
    const headers = new Headers(request.headers);
    headers.set(CUSTOM_DOMAIN_HEADER, host.id);
    return NextResponse.next({ request: { headers } });
  }

  // GS1 Digital Link: a product page's GTIN, resolved for this domain only.
  if (GS1_PATH.test(pathname)) {
    const headers = new Headers(request.headers);
    headers.set(CUSTOM_DOMAIN_HEADER, host.id);
    return NextResponse.rewrite(new URL(`/gs1${pathname}`, request.url), {
      request: { headers },
    });
  }

  // `/<slug>` is the short link; `/p/<slug>` the hosted page it redirects to.
  const isPagePath = pathname.startsWith("/p/");
  const slug = pathname.slice(isPagePath ? 3 : 1);
  if (isValidSlug(slug)) {
    const headers = new Headers(request.headers);
    headers.set(CUSTOM_DOMAIN_HEADER, host.id);
    let target = isPagePath ? `/p/${slug}` : `/q/${slug}`;
    // NFC links (`/<slug>?nfc`, lib/nfc/links.ts) carry their marker in the
    // rewrite itself, so the tap counts as one wherever the app runs; so do
    // `/p/<slug>?nfc` visits, for a /p/ path alias the hosted page route
    // sends on (app/(app)/p/[slug]/page.tsx).
    if (request.nextUrl.searchParams.has(NFC_PARAM)) {
      target += `?${NFC_PARAM}`;
    }
    return NextResponse.rewrite(new URL(target, request.url), {
      request: { headers },
    });
  }

  // Another provider's link kept on this domain (an exact path; the query
  // string never counts, as with back-halves).
  const aliasPath = aliasPathOf(pathname);
  if (aliasPath && (await hasAliases(host.id))) {
    const headers = new Headers(request.headers);
    headers.set(CUSTOM_DOMAIN_HEADER, host.id);
    let target = `${ALIAS_ROUTE}${aliasPath
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/")}`;
    if (request.nextUrl.searchParams.has(NFC_PARAM)) {
      target += `?${NFC_PARAM}`;
    }
    return NextResponse.rewrite(new URL(target, request.url), {
      request: { headers },
    });
  }
  return hostPage(
    404,
    "QR code not found",
    "This link doesn't lead to a QR code. Its owner may have removed it, or the link was mistyped.",
  );
}
