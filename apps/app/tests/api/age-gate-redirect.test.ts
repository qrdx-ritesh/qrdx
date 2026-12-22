// The age gate at the short link (lib/age-gate): its place in the pipeline
// (after the ended states and the password), the screen without the
// destination, Yes/No as plain form posts, birth-date mode's fallback, the
// 303 answers, counting without personal data, bots, and a database without
// the new column or table. Runs the real pipeline against in-memory tables,
// like link-preview-redirect.test.ts.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const NOW = new Date("2026-12-22T12:00:00Z");
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const SLACK = "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)";
const DESTINATION = "https://www.brewery.example/taproom?table=4";

const YES_NO = {
  age: { minimum: 21, answer: "yes-no", underAgeUrl: null },
  notice: null,
  logo: null,
};
const NOTICE = {
  age: null,
  notice: {
    title: "Members only",
    message: "This page is for trade customers.\nPrices exclude VAT.",
    checkbox: { label: "I'm a trade customer" },
    continueLabel: "Enter",
    leave: { label: "Take me back", url: "https://www.brewery.example/" },
  },
  logo: "https://cdn.brewery.example/logo.png",
};

function seedCode(overrides: Record<string, unknown> = {}) {
  fakeDb.seed("qrCode", [
    {
      id: "code_1",
      userId: "u_alice",
      organizationId: null,
      slug: "Beer123",
      slugScope: "",
      kind: "redirect",
      destinationUrl: DESTINATION,
      domainId: null,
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
      ageGate: YES_NO,
      frozenAt: null,
      title: "Taproom",
      updatedAt: new Date("2026-10-01T00:00:00Z"),
      ...overrides,
    },
  ]);
}

async function visit(
  ua: string,
  {
    method = "GET",
    url = "http://localhost:3000/q/Beer123",
    headers = {},
    body,
  }: {
    method?: "GET" | "HEAD" | "POST";
    url?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  const request = new NextRequest(new URL(url), {
    method,
    headers: {
      "user-agent": ua,
      "x-real-ip": "203.0.113.7",
      ...(body !== undefined && {
        "content-type": "application/x-www-form-urlencoded",
      }),
      ...headers,
    },
    ...(body !== undefined && { body }),
  });
  const handler =
    method === "HEAD" ? route.HEAD : method === "POST" ? route.POST : route.GET;
  const response = await handler(request, {
    params: Promise.resolve({ slug: "Beer123" }),
  });
  for (const task of state.afterQueue.splice(0)) await task();
  return response;
}

const post = (body: string, ua = PHONE) => visit(ua, { method: "POST", body });
const scansRecorded = () => fakeDb.rows("qrScan").length;
const counts = () => {
  const [row] = fakeDb.rows("ageGateDaily");
  return row
    ? { shown: row.shown, passed: row.passed, declined: row.declined }
    : { shown: 0, passed: 0, declined: 0 };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  fakeDb.resetAll();
  fakeDb.unique("ageGateDaily", "qrCodeId", "day");
  state.afterQueue = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a code without an age gate", () => {
  it("redirects exactly as before", async () => {
    seedCode({ ageGate: null });
    const response = await visit(PHONE);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(DESTINATION);
    expect(scansRecorded()).toBe(1);
    expect(fakeDb.rows("ageGateDaily")).toHaveLength(0);
  });
});

describe("the Yes/No age question", () => {
  it("shows the screen, never the destination, and counts the scan once", async () => {
    seedCode();
    const response = await visit(PHONE);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Are you 21 or older?");
    expect(html).toContain('name="answer" type="submit" value="yes"');
    expect(html).toContain('value="no" formnovalidate');
    expect(html).not.toContain("brewery.example");
    expect(html).not.toContain("<script");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-security-policy")).not.toContain(
      "form-action",
    );
    expect(scansRecorded()).toBe(1);
    expect(counts()).toEqual({ shown: 1, passed: 0, declined: 0 });
  });

  it("Yes posts back and gets a 303 to the destination, without a second scan", async () => {
    seedCode();
    const response = await post("answer=yes");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(DESTINATION);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(scansRecorded()).toBe(0);
    expect(counts()).toEqual({ shown: 0, passed: 1, declined: 0 });
  });

  it("No goes to the 'not available' screen, which records nothing", async () => {
    seedCode();
    const response = await post("answer=no");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("?unavailable");
    expect(counts()).toEqual({ shown: 0, passed: 0, declined: 1 });

    const page = await visit(PHONE, {
      url: "http://localhost:3000/q/Beer123?unavailable",
    });
    expect(page.status).toBe(403);
    const html = await page.text();
    expect(html).toContain("This content isn&#39;t available");
    expect(html).not.toContain("brewery.example");
    expect(scansRecorded()).toBe(0);
    expect(counts().shown).toBe(0);
  });

  it("No goes to the owner's under-age link when there is one", async () => {
    seedCode({
      ageGate: {
        ...YES_NO,
        age: { ...YES_NO.age, underAgeUrl: "https://kids.example/" },
      },
    });
    const response = await post("answer=no");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://kids.example/");
  });

  it("speaks the scanner's language", async () => {
    seedCode();
    const response = await visit(PHONE, {
      headers: { "accept-language": "es-ES,es;q=0.9" },
    });
    expect(response.headers.get("content-language")).toBe("es");
  });

  it("re-shows the screen for an answer it doesn't know", async () => {
    seedCode();
    const response = await post("answer=maybe");
    expect(response.status).toBe(400);
    expect(counts()).toEqual({ shown: 0, passed: 0, declined: 0 });
  });
});

describe("the order of the checks", () => {
  it("an ended code goes to its fallback, without the screen", async () => {
    seedCode({
      pausedAt: new Date("2026-12-01T00:00:00Z"),
      fallbackUrl: "https://www.brewery.example/closed",
    });
    const response = await visit(PHONE);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://www.brewery.example/closed",
    );
    expect(counts().shown).toBe(0);
  });

  it("the password comes before the screen", async () => {
    seedCode({
      passwordHash:
        "$2a$10$abcdefghijklmnopqrstuuJ9.MpLgP3y5lyb2QHnsG2HyYpEeZ3m",
    });
    const html = await (await visit(PHONE)).text();
    expect(html).toContain('type="password"');
    expect(html).not.toContain('value="yes"');
  });
});

describe("a notice with a checkbox and a leave button", () => {
  it("shows the owner's words as written, the logo, and no destination", async () => {
    seedCode({ ageGate: NOTICE });
    const response = await visit(PHONE);
    const html = await response.text();
    expect(html).toContain("<h1>Members only</h1>");
    expect(html).toContain(
      "This page is for trade customers.\nPrices exclude VAT.",
    );
    expect(html).toContain('name="consent" type="checkbox" value="1" required');
    expect(html).toContain("I&#39;m a trade customer");
    expect(html).toContain(">Enter</button>");
    expect(html).toContain(">Take me back</button>");
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).not.toContain(DESTINATION);
    expect(html).not.toContain("https://www.brewery.example/");
    expect(response.headers.get("content-security-policy")).toContain(
      "img-src https://cdn.brewery.example",
    );
  });

  it("needs the box ticked to pass", async () => {
    seedCode({ ageGate: NOTICE });
    const missing = await post("answer=yes");
    expect(missing.status).toBe(400);
    expect(await missing.text()).toContain("Tick the box to continue.");
    const ticked = await post("answer=yes&consent=1");
    expect(ticked.status).toBe(303);
    expect(ticked.headers.get("location")).toBe(DESTINATION);
    expect(counts()).toEqual({ shown: 0, passed: 1, declined: 0 });
  });

  it("leave goes to the owner's link and counts as declined", async () => {
    seedCode({ ageGate: NOTICE });
    const response = await post("answer=leave");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://www.brewery.example/",
    );
    expect(counts()).toEqual({ shown: 0, passed: 0, declined: 1 });
  });
});

describe("birth-date mode", () => {
  const BIRTH_DATE = {
    ...YES_NO,
    age: { minimum: 18, answer: "birth-date", underAgeUrl: null },
  };

  it("never names the date field, and keeps Yes/No for browsers without scripts", async () => {
    seedCode({ ageGate: BIRTH_DATE });
    const response = await visit(PHONE);
    const html = await response.text();
    expect(html).toMatch(/<input id="qs-dob-input" type="date"[^>]*>/);
    expect(html).not.toMatch(/<input id="qs-dob-input"[^>]*name=/);
    expect(html).toContain('<div id="qs-dob" hidden>');
    expect(html).toContain('<div class="qs-acts" id="qs-yn">');
    expect(html).toContain('value="yes">Yes, I&#39;m 18 or older</button>');
    expect(html).toContain(
      '<input id="qs-answer" name="answer" type="hidden" value="" disabled>',
    );
    // The script is the page's only one, allowed by its nonce; it makes no requests.
    const nonce = /<script nonce="([^"]+)">/.exec(html)?.[1];
    expect(nonce).toBeTruthy();
    expect(response.headers.get("content-security-policy")).toContain(
      `script-src 'nonce-${nonce}'`,
    );
    expect(html).not.toMatch(
      /fetch\(|XMLHttpRequest|sendBeacon|localStorage|cookie/,
    );
    expect(html).not.toContain("brewery.example");
  });

  it("takes the outcome the script posts (the hidden field comes before a button's value)", async () => {
    seedCode({ ageGate: BIRTH_DATE });
    expect((await post("answer=yes")).headers.get("location")).toBe(
      DESTINATION,
    );
    expect((await post("answer=&answer=no")).headers.get("location")).toBe(
      "?unavailable",
    );
  });
});

describe("bots", () => {
  it("get the screen (noindex), never the destination, and aren't counted", async () => {
    seedCode();
    const response = await visit(SLACK);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(await response.text()).not.toContain("brewery.example");
    expect(scansRecorded()).toBe(0);
    await post("answer=yes", SLACK);
    expect(fakeDb.rows("ageGateDaily")).toHaveLength(0);
  });

  it("get the owner's link preview when there is one, without the destination's host", async () => {
    seedCode({
      linkPreview: { title: "Taproom", description: null, image: null },
    });
    const response = await visit(SLACK);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Taproom");
    expect(html).not.toContain("brewery.example");
  });
});

describe("a hosted page behind the gate", () => {
  it("passing goes to the page with a pass, on the host scanned", async () => {
    seedCode({ kind: "page" });
    const response = await post("answer=yes");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toMatch(
      /^\/p\/Beer123\?pass=\d+\.[\w-]{43}$/,
    );
  });
});

describe("before the SQL is applied", () => {
  it("without the age_gate column, scans redirect as if there were no gate", async () => {
    seedCode();
    fakeDb.missingColumn("qrCode", "ageGate");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const response = await visit(PHONE);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(DESTINATION);
    expect(scansRecorded()).toBe(1);
    warn.mockRestore();
  });

  it("without age_gate_daily, the screen still works and counting skips quietly", async () => {
    seedCode();
    fakeDb.missing("ageGateDaily");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await visit(PHONE)).status).toBe(200);
    expect(scansRecorded()).toBe(1);
    expect((await post("answer=yes")).status).toBe(303);
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });
});

describe("an uploaded logo", () => {
  it("lets the screen load it from storage, where the file link redirects", async () => {
    const { logoImageSources } = await import("@/lib/age-gate/screen");
    const app = new URL(
      process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    ).origin;
    const uploaded = logoImageSources(`${app}/api/files/file_1`);
    expect(uploaded.split(" ")).toEqual(
      expect.arrayContaining([app, "https://*.r2.cloudflarestorage.com"]),
    );
    expect(logoImageSources("https://cdn.example.com/logo.png")).toBe(
      "https://cdn.example.com",
    );
  });
});

describe("a workspace's branding on its custom domain", () => {
  const branded = () => {
    fakeDb.seed("customDomain", [
      {
        id: "dom_1",
        userId: "u_alice",
        organizationId: "org_1",
        hostname: "go.brewery.example",
        verified: true,
      },
    ]);
    fakeDb.seed("gateBranding", [
      {
        organizationId: "org_1",
        logo: "https://cdn.brewery.example/brand.png",
        accentColor: "#7a1f2b",
      },
    ]);
  };

  it("dresses the screen of a code on that domain", async () => {
    seedCode({ domainId: "dom_1", organizationId: "org_1" });
    branded();
    const html = await (await visit(PHONE)).text();
    expect(html).toContain("https://cdn.brewery.example/brand.png");
    expect(html).toContain("--blue:#7a1f2b");
  });

  it("dresses the not-available screen after No", async () => {
    seedCode({ domainId: "dom_1", organizationId: "org_1" });
    branded();
    const response = await visit(PHONE, {
      url: "http://localhost:3000/q/Beer123?unavailable",
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("brand.png");
  });

  it("leaves a code on the default link plain", async () => {
    seedCode({ organizationId: "org_1" });
    branded();
    const html = await (await visit(PHONE)).text();
    expect(html).not.toContain("brand.png");
    expect(html).not.toContain("--blue:#7a1f2b");
  });
});
