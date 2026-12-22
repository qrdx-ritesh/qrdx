// App links on a custom domain (custom_domain.app_links): the iOS and Android
// apps that may open the domain's short links. Pure and client-safe: the
// domains page, the server action and the two files the domain serves
// (app/(app)/dashboard/domains/_lib/host-routing.ts) read these rules.
//
// What it does: a phone with one of these apps installed opens the app when
// someone taps or scans a claimed link, without asking QRdx; without the
// app, the link opens in the browser and redirects as always, or, when the
// owner added a store link (`stores`), sends the phone to the app's store page
// (app/q/[slug]/resolve.ts).

import { z } from "zod";

export const APPLE_APP_SITE_ASSOCIATION_PATH =
  "/.well-known/apple-app-site-association";
export const ASSET_LINKS_PATH = "/.well-known/assetlinks.json";

export const MAX_APPS = 10;
export const MAX_FINGERPRINTS = 10;
export const MAX_PATHS = 20;

/** `<Team ID>.<bundle ID>`: Apple's 10-character team id, then the bundle id. */
const APPLE_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/;
/** A Java-style package name with at least two parts. */
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/;
/** A path pattern Apple matches: starts with "/", `*` and `?` wildcards. */
const PATH_PATTERN = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?]*$/;

/** "AB:CD:…" (32 bytes) from any case, with or without colons. */
export function normalizeFingerprint(value: string): string | null {
  const hex = value.replace(/^SHA-?256:\s*/i, "").replace(/[\s:]/g, "");
  if (!/^[0-9A-Fa-f]{64}$/.test(hex)) return null;
  return hex.toUpperCase().match(/../g)?.join(":") ?? null;
}

const fingerprintSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const normalized = normalizeFingerprint(value);
    if (!normalized) {
      ctx.addIssue({
        code: "custom",
        message: `${value.length > 20 ? `${value.slice(0, 20)}…` : value} isn't a SHA-256 certificate fingerprint (64 hex digits)`,
      });
      return z.NEVER;
    }
    return normalized;
  });

const MAX_STORE_URL_LENGTH = 500;

/** An https URL on exactly this host, without a port or credentials. */
function storeUrl(value: string, host: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === host &&
      !(url.port || url.username || url.password)
      ? url
      : null;
  } catch {
    return null;
  }
}

/** A store link field: empty is null, anything else must pass `accepts`. */
const storeSchema = (accepts: (value: string) => URL | null, message: string) =>
  z
    .string()
    .trim()
    .max(MAX_STORE_URL_LENGTH)
    .nullable()
    .transform((value, ctx) => {
      if (!value) return null;
      const url = accepts(value);
      if (url) return url.href;
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    });

const appStoreSchema = storeSchema((value) => {
  const url = storeUrl(value, "apps.apple.com");
  return url && /\/id\d+$/.test(url.pathname) ? url : null;
}, "App Store links look like https://apps.apple.com/app/id123456789");

const playStoreSchema = storeSchema((value) => {
  const url = storeUrl(value, "play.google.com");
  return url?.pathname === "/store/apps/details" &&
    ANDROID_PACKAGE.test(url.searchParams.get("id") ?? "")
    ? url
    : null;
}, "Google Play links look like https://play.google.com/store/apps/details?id=com.example.app");

export const appLinksSchema = z
  .object({
    ios: z
      .object({
        appIds: z
          .array(
            z
              .string()
              .trim()
              .regex(
                APPLE_APP_ID,
                "Apple app IDs look like ABCDE12345.com.example.app (Team ID, then bundle ID)",
              ),
          )
          .max(MAX_APPS),
        paths: z
          .array(
            z
              .string()
              .trim()
              .max(200)
              .regex(PATH_PATTERN, 'Paths start with "/", such as /menu-*'),
          )
          .max(MAX_PATHS),
      })
      .nullable(),
    android: z
      .array(
        z.object({
          packageName: z
            .string()
            .trim()
            .max(255)
            .regex(
              ANDROID_PACKAGE,
              "Android package names look like com.example.app",
            ),
          fingerprints: z.array(fingerprintSchema).min(1).max(MAX_FINGERPRINTS),
        }),
      )
      .max(MAX_APPS),
    /** Where a phone without the app goes; absent or null: the destination. */
    stores: z
      .object({ appStore: appStoreSchema, playStore: playStoreSchema })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.stores?.appStore && !value.ios?.appIds.length) {
      ctx.addIssue({
        code: "custom",
        path: ["stores", "appStore"],
        message: "Add an Apple app ID to use an App Store link",
      });
    }
    if (value.stores?.playStore && value.android.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["stores", "playStore"],
        message: "Add an Android package name to use a Google Play link",
      });
    }
  });

export type AppLinks = z.output<typeof appLinksSchema>;
export type AppLinksInput = z.input<typeof appLinksSchema>;

/** Settings with nothing in them are stored as null. */
export function normalizeAppLinks(
  value: AppLinks | null | undefined,
): AppLinks | null {
  if (!value) return null;
  const ios =
    value.ios && value.ios.appIds.length > 0
      ? {
          appIds: [...new Set(value.ios.appIds)],
          paths: [...new Set(value.ios.paths)],
        }
      : null;
  const android = value.android.map((app) => ({
    packageName: app.packageName,
    fingerprints: [...new Set(app.fingerprints)],
  }));
  if (!(ios || android.length > 0)) return null;
  const appStore = (ios && value.stores?.appStore) || null;
  const playStore = (android.length > 0 && value.stores?.playStore) || null;
  return appStore || playStore
    ? { ios, android, stores: { appStore, playStore } }
    : { ios, android };
}

/** The stored column, or null when it's empty or broken (never throws). */
export function parseAppLinks(value: unknown): AppLinks | null {
  const parsed = appLinksSchema.safeParse(value);
  return parsed.success ? normalizeAppLinks(parsed.data) : null;
}

/**
 * Paths an app claims when the owner lists none: every short link, but not
 * the hosted pages, shared stats or the endpoints pages call.
 */
const DEFAULT_EXCLUDED = ["/p/*", "/stats/*", "/api/*", "/.well-known/*"];

/**
 * Whether a path matches an Apple path pattern (`*`: any run of characters,
 * `?`: any one). Walks both once per `*`, so no pattern can make it slow the
 * way a generated regular expression could.
 */
function matchesPath(pattern: string, path: string): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let resume = 0;
  while (i < path.length) {
    if (pattern[p] === "*") {
      star = p++;
      resume = i;
    } else if (pattern[p] === "?" || pattern[p] === path[i]) {
      p++;
      i++;
    } else if (star >= 0) {
      p = star + 1;
      i = ++resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/**
 * The store page for a visitor who reached QRdx on this link, so the app
 * didn't open it; null: send them to the destination. iOS follows the paths
 * the app claims. Android apps declare their own paths, which QRdx can't
 * see, so every link counts.
 */
export function storeFallbackUrl(
  links: AppLinks | null,
  { os, path }: { os: string | null; path: string },
): string | null {
  if (os === "Android") return links?.stores?.playStore ?? null;
  if (os !== "iOS" || !links?.ios) return null;
  const { paths } = links.ios;
  if (paths.length > 0 && !paths.some((entry) => matchesPath(entry, path))) {
    return null;
  }
  return links.stores?.appStore ?? null;
}

/** /.well-known/apple-app-site-association, or null when no iOS app is set. */
export function appleAppSiteAssociation(links: AppLinks | null) {
  if (!links?.ios) return null;
  const components =
    links.ios.paths.length > 0
      ? links.ios.paths.map((path) => ({ "/": path }))
      : [
          ...DEFAULT_EXCLUDED.map((path) => ({ "/": path, exclude: true })),
          { "/": "/*" },
        ];
  return {
    applinks: {
      details: [{ appIDs: links.ios.appIds, components }],
    },
  };
}

/** /.well-known/assetlinks.json, or null when no Android app is set. */
export function assetLinks(links: AppLinks | null) {
  if (!links || links.android.length === 0) return null;
  return links.android.map((app) => ({
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: app.packageName,
      sha256_cert_fingerprints: app.fingerprints,
    },
  }));
}
