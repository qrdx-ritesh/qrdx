// The workspace's default look for the gate screen on its custom domains
// (lib/age-gate/branding): the rules, what the screen shows, and who may save
// it. Runs against in-memory tables; nothing connects to a database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../support/fake-db";

const state = vi.hoisted(() => ({ plan: "pro" }));

vi.mock(
  "drizzle-orm",
  async () => (await import("../support/fake-db")).drizzle,
);
vi.mock(
  "@repo/database",
  async () => (await import("../support/fake-db")).repoDatabase,
);
vi.mock("@/lib/plans", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/plans")>();
  return { ...actual, getPlanForScope: async () => state.plan };
});
vi.mock("@/ee/audit-log/record", () => ({ recordAuditEvent: vi.fn() }));

const { contrastWithWhite, normalizeGateBranding, parseGateBranding } =
  await import("@/lib/age-gate/branding");
const { gateBrandingForCode, getGateBranding, setGateBranding } = await import(
  "@/lib/age-gate/branding-server"
);
const { ageGatePage, ageGateUnavailablePage } = await import(
  "@/lib/age-gate/screen"
);
const { parseAgeGate } = await import("@/lib/age-gate/shared");

const LOGO = "https://cdn.brewery.example/logo.png";
const CODE_LOGO = "https://img.cider.example/own.png";
const BRANDING = { logo: LOGO, accentColor: "#7a1f2b" };
const owner = {
  userId: "u_alice",
  organizationId: "org_1",
  role: "owner" as const,
};

const gate = (logo: string | null = null) => {
  const parsed = parseAgeGate({
    age: { minimum: 18, answer: "yes-no", underAgeUrl: null },
    notice: null,
    logo,
  });
  if (!parsed) throw new Error("bad gate");
  return parsed;
};

function seedDomain(overrides: Record<string, unknown> = {}) {
  fakeDb.seed("customDomain", [
    {
      id: "dom_1",
      userId: "u_alice",
      organizationId: "org_1",
      hostname: "go.brewery.example",
      verified: true,
      ...overrides,
    },
  ]);
}

beforeEach(() => {
  fakeDb.resetAll();
  fakeDb.unique("gateBranding", "organizationId");
  state.plan = "pro";
});

describe("the rules", () => {
  it("keeps a logo and a color, and stores nothing when both are empty", () => {
    expect(
      normalizeGateBranding({ logo: LOGO, accentColor: "#7A1F2B" }),
    ).toEqual(BRANDING);
    expect(normalizeGateBranding({ logo: "", accentColor: "" })).toBeNull();
    expect(normalizeGateBranding(null)).toBeNull();
  });

  it("refuses a color its white label can't be read on, and non-https logos", () => {
    expect(contrastWithWhite("#000000")).toBeCloseTo(21);
    expect(() => normalizeGateBranding({ accentColor: "#ffd400" })).toThrow(
      "darker",
    );
    expect(() => normalizeGateBranding({ accentColor: "red" })).toThrow(
      "hex color",
    );
    expect(() =>
      normalizeGateBranding({ accentColor: "#000}</style>" }),
    ).toThrow();
    expect(() =>
      normalizeGateBranding({ logo: "http://cdn.example/a.png" }),
    ).toThrow("https");
  });

  it("drops only the stored value that no longer passes", () => {
    expect(parseGateBranding({ logo: LOGO, accentColor: "#ffffff" })).toEqual({
      logo: LOGO,
      accentColor: null,
    });
    expect(parseGateBranding({ logo: null, accentColor: null })).toBeNull();
  });
});

describe("the screen", () => {
  it("shows the workspace's logo and color", async () => {
    const response = ageGatePage({ slug: "abc" }, gate(), undefined, {
      branding: BRANDING,
    });
    const html = await response.text();
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain("body.qs{--blue:#7a1f2b;--blue-h:#6b1b26}");
    expect(html).toContain(".qs-logo{");
    expect(response.headers.get("content-security-policy")).toContain(
      "img-src https://cdn.brewery.example;",
    );
  });

  it("lets the code's own logo win", async () => {
    const response = ageGatePage({ slug: "abc" }, gate(CODE_LOGO), undefined, {
      branding: BRANDING,
    });
    const html = await response.text();
    expect(html).toContain(CODE_LOGO);
    expect(html).not.toContain(LOGO);
    expect(response.headers.get("content-security-policy")).not.toContain(
      "cdn.brewery.example",
    );
  });

  it("is unchanged without branding", async () => {
    const html = await ageGatePage({ slug: "abc" }, gate()).text();
    expect(html).not.toContain("body.qs{");
    expect(html).not.toContain("<img");
  });

  it("brands the not-available screen too", async () => {
    const response = ageGateUnavailablePage(
      { slug: "abc", ageGate: gate() },
      undefined,
      BRANDING,
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toContain(`src="${LOGO}"`);
    expect(response.headers.get("content-security-policy")).toContain(
      "img-src https://cdn.brewery.example;",
    );
  });

  it("keeps the code's own logo on the not-available screen", async () => {
    const html = await ageGateUnavailablePage(
      { slug: "abc", ageGate: gate(CODE_LOGO) },
      undefined,
      BRANDING,
    ).text();
    expect(html).toContain(CODE_LOGO);
    expect(html).not.toContain(LOGO);
  });
});

describe("which codes get it", () => {
  it("applies to codes on the workspace's verified domain only", async () => {
    seedDomain();
    await setGateBranding(owner, BRANDING);
    expect(await gateBrandingForCode({ domainId: "dom_1" })).toEqual(BRANDING);
    expect(await gateBrandingForCode({ domainId: null })).toBeNull();
    expect(await gateBrandingForCode({ domainId: "dom_other" })).toBeNull();
  });

  it("skips an unverified domain and another workspace's", async () => {
    seedDomain({ verified: false });
    await setGateBranding(owner, BRANDING);
    expect(await gateBrandingForCode({ domainId: "dom_1" })).toBeNull();
    fakeDb.reset();
    seedDomain({ organizationId: "org_2" });
    await setGateBranding(owner, BRANDING);
    expect(await gateBrandingForCode({ domainId: "dom_1" })).toBeNull();
  });

  it("shows the plain screen while the table doesn't exist", async () => {
    seedDomain();
    fakeDb.missing("gateBranding");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await gateBrandingForCode({ domainId: "dom_1" })).toBeNull();
    expect(await getGateBranding(owner)).toBeNull();
    warn.mockRestore();
  });
});

describe("saving", () => {
  it("updates one row per workspace and removes it with null", async () => {
    await setGateBranding(owner, BRANDING);
    await setGateBranding(owner, { logo: null, accentColor: "#000000" });
    expect(fakeDb.rows("gateBranding")).toHaveLength(1);
    expect(await getGateBranding(owner)).toEqual({
      logo: null,
      accentColor: "#000000",
    });
    await setGateBranding(owner, null);
    expect(fakeDb.rows("gateBranding")).toHaveLength(0);
  });

  it("is for owners and admins", async () => {
    await expect(
      setGateBranding({ ...owner, role: "member" as never }, BRANDING),
    ).rejects.toThrow();
    expect(fakeDb.rows("gateBranding")).toHaveLength(0);
  });

  it("needs a plan with custom domains to set, not to remove", async () => {
    await setGateBranding(owner, BRANDING);
    state.plan = "free";
    await expect(
      setGateBranding(owner, { logo: null, accentColor: "#000000" }),
    ).rejects.toMatchObject({ code: "PLAN_REQUIRED" });
    await setGateBranding(owner, null);
    expect(fakeDb.rows("gateBranding")).toHaveLength(0);
  });
});
