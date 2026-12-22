// Store links on a custom domain's app links: a phone that reaches the short
// link didn't open the app, so it goes to the app's store page (lib/app-links,
// app/q/[slug]/resolve.ts). Runs the real pipeline against in-memory tables.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../support/fake-db";

const state = vi.hoisted(() => ({
  afterQueue: [] as (() => unknown)[],
}));

vi.mock(
  "drizzle-orm",
  async () => (await import("../support/fake-db")).drizzle,
);
vi.mock(
  "@repo/database",
  async () => (await import("../support/fake-db")).repoDatabase,
);
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    state.afterQueue.push(task);
  },
}));
vi.mock("@repo/rate-limit", () => ({
  slidingWindow: () => ({}),
  createRateLimiter: () => ({
    limit: async () => ({
      success: true,
      limit: 120,
      remaining: 119,
      reset: Date.now() + 10_000,
      pending: Promise.resolve(),
    }),
  }),
}));
vi.mock("@repo/auth/server", () => ({
  auth: { api: { getSession: async () => null } },
}));
vi.mock("@/lib/events/emit", () => ({
  emitScanRecorded: async () => {},
}));

const route = await import("@/app/q/[slug]/route");
const { CUSTOM_DOMAIN_HEADER } = await import(
  "@/app/(app)/dashboard/domains/_lib/hostname"
);
const { appLinksSchema, normalizeAppLinks, storeFallbackUrl } = await import(
  "@/lib/app-links/shared"
);

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const GOOGLEBOT_PHONE =
  "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

const APP_STORE = "https://apps.apple.com/app/id123456789";
const PLAY_STORE =
  "https://play.google.com/store/apps/details?id=com.brand.app";
const DESTINATION = "https://www.cafe.example/menu";
const FINGERPRINT = Array.from({ length: 32 }, () => "AB").join(":");

const LINKS = {
  ios: { appIds: ["ABCDE12345.com.brand.app"], paths: [] as string[] },
  android: [{ packageName: "com.brand.app", fingerprints: [FINGERPRINT] }],
  stores: { appStore: APP_STORE, playStore: PLAY_STORE },
};

// The settings are cached by domain id, so each test gets its own.
let next = 0;
function seed(appLinks: unknown, code: Record<string, unknown> = {}) {
  next += 1;
  const domainId = `dom_${next}`;
  fakeDb.seed("customDomain", [
    { id: domainId, hostname: `go${next}.brand.com`, verified: true, appLinks },
  ]);
  fakeDb.seed("qrCode", [
    {
      id: "code_1",
      userId: "u_alice",
      organizationId: null,
      slug: "Menu123",
      slugScope: domainId,
      kind: "redirect",
      destinationUrl: DESTINATION,
      domainId,
      isActive: true,
      archivedAt: null,
      deletedAt: null,
      scanCount: 0,
      lastScannedAt: null,
      passwordHash: null,
      startsAt: null,
      expiresAt: null,
      scanLimit: null,
      pausedAt: null,
      fallbackUrl: null,
      routing: null,
      utm: null,
      pixels: null,
      linkPreview: null,
      frozenAt: null,
      title: "Menu",
      updatedAt: new Date("2026-10-01T00:00:00Z"),
      ...code,
    },
  ]);
  return domainId;
}

async function visit(ua: string, domainId: string | null) {
  const request = new NextRequest(new URL("http://localhost:3000/q/Menu123"), {
    headers: {
      "user-agent": ua,
      "x-real-ip": "203.0.113.7",
      ...(domainId && { [CUSTOM_DOMAIN_HEADER]: domainId }),
    },
  });
  const response = await route.GET(request, {
    params: Promise.resolve({ slug: "Menu123" }),
  });
  for (const task of state.afterQueue.splice(0)) await task();
  return response;
}

const location = async (ua: string, domainId: string | null) =>
  (await visit(ua, domainId)).headers.get("location");

beforeEach(() => {
  fakeDb.resetAll();
  state.afterQueue = [];
});

describe("store link settings", () => {
  const parse = (stores: unknown, overrides = {}) =>
    appLinksSchema.safeParse({ ...LINKS, ...overrides, stores }).success;

  it("takes App Store and Google Play app pages only", () => {
    expect(parse(LINKS.stores)).toBe(true);
    expect(parse({ appStore: "", playStore: null })).toBe(true);
    for (const appStore of [
      "http://apps.apple.com/app/id123",
      "https://apps.apple.com.evil.example/app/id123",
      "https://user@apps.apple.com/app/id123",
      "https://apps.apple.com/",
      "javascript:alert(1)",
    ]) {
      expect(parse({ appStore, playStore: null })).toBe(false);
    }
    for (const playStore of [
      "https://play.google.com/store/apps",
      "https://play.google.com/redirect?id=com.brand.app",
      "https://evil.example/store/apps/details?id=com.brand.app",
    ]) {
      expect(parse({ appStore: null, playStore })).toBe(false);
    }
  });

  it("needs the platform's app", () => {
    expect(parse(LINKS.stores, { ios: null })).toBe(false);
    expect(parse(LINKS.stores, { android: [] })).toBe(false);
  });

  it("stores nothing for empty links", () => {
    const parsed = appLinksSchema.parse({
      ...LINKS,
      stores: { appStore: "", playStore: "" },
    });
    expect(normalizeAppLinks(parsed)).not.toHaveProperty("stores");
  });

  it("follows the claimed paths on iOS only", () => {
    const links = appLinksSchema.parse({
      ...LINKS,
      ios: { ...LINKS.ios, paths: ["/menu-*", "/a?c"] },
    });
    const ios = (path: string) => storeFallbackUrl(links, { os: "iOS", path });
    expect(ios("/menu-lunch")).toBe(APP_STORE);
    expect(ios("/abc")).toBe(APP_STORE);
    expect(ios("/Menu123")).toBe(null);
    expect(ios("/abcd")).toBe(null);
    expect(storeFallbackUrl(links, { os: "Android", path: "/Menu123" })).toBe(
      PLAY_STORE,
    );
  });
});

describe("scanning on a domain with store links", () => {
  it("sends each phone to its store and counts the scan", async () => {
    const domainId = seed(LINKS);
    expect(await location(IPHONE, domainId)).toBe(APP_STORE);
    expect(await location(ANDROID, domainId)).toBe(PLAY_STORE);
    expect(fakeDb.rows("qrScan")).toHaveLength(2);
  });

  it("sends computers and crawlers to the destination", async () => {
    const domainId = seed(LINKS);
    expect(await location(DESKTOP, domainId)).toBe(DESTINATION);
    expect(await location(GOOGLEBOT_PHONE, domainId)).toBe(DESTINATION);
  });

  it("changes nothing off the custom domain or without store links", async () => {
    seed(LINKS, { domainId: null, slugScope: "" });
    expect(await location(IPHONE, null)).toBe(DESTINATION);
    fakeDb.resetAll();
    const domainId = seed({ ios: LINKS.ios, android: LINKS.android });
    expect(await location(IPHONE, domainId)).toBe(DESTINATION);
  });

  it("lets the code's own matching rule win", async () => {
    const url = "https://www.cafe.example/iphone";
    const domainId = seed(LINKS, {
      routing: {
        rules: [
          {
            id: "ios",
            enabled: true,
            conditions: [{ type: "os", os: ["iOS"] }],
            action: { type: "redirect", url },
          },
        ],
      },
    });
    expect(await location(IPHONE, domainId)).toBe(url);
    expect(await location(ANDROID, domainId)).toBe(PLAY_STORE);
  });

  it("still opens hosted pages", async () => {
    const domainId = seed(LINKS, { kind: "page" });
    expect(await location(IPHONE, domainId)).toBe("/p/Menu123");
  });
});
