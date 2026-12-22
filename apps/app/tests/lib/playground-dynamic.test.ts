import { describe, expect, it } from "vitest";
import { createBlock, parseLandingPageContent } from "@/lib/landing/blocks";
import { buildTemplateContent } from "@/lib/landing/templates";
import {
  type DynamicPageDraft,
  dynamicPlanFor,
  hasTypeDynamic,
} from "@/lib/playground-dynamic";
import type { QRContentConfig } from "@/types/qr-content";

function pageOf(config: QRContentConfig): DynamicPageDraft {
  const plan = dynamicPlanFor(config.type, config);
  if (plan?.kind !== "page") throw new Error("expected a page plan");
  return plan.page;
}

/** The page as createPage builds it, checked like a publish. */
function published(draft: DynamicPageDraft) {
  const parsed = parseLandingPageContent(
    {
      ...buildTemplateContent(draft.type),
      blocks: draft.blocks.map(({ type, props }) => ({
        ...createBlock(type),
        props,
      })),
    },
    { mode: "write" },
  );
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message);
  return parsed.data.blocks.map((block) => block.props);
}

describe("hasTypeDynamic", () => {
  it("covers web addresses and the three page types", () => {
    for (const type of [
      "vcard",
      "wifi",
      "calendar-event",
      "whatsapp",
      "google-drive",
      "app-store",
      "google-forms",
      "linktree",
    ] as const) {
      expect(hasTypeDynamic(type), type).toBe(true);
    }
  });

  it("leaves the website form, payments, secrets and the rest alone", () => {
    for (const type of ["url", "text", "upi", "totp", "dubsh"] as const) {
      expect(hasTypeDynamic(type), type).toBe(false);
    }
  });
});

describe("dynamicPlanFor", () => {
  it("puts every contact field on the page, and no sample", () => {
    const [contact] = published(
      pageOf({
        type: "vcard",
        firstName: "Asha",
        lastName: "Rao",
        organization: "Rao Studio",
        phone: "+91 98765 43210",
        email: "asha@example.com",
        url: "example.com",
        address: "12 Lake Road, Pune",
        note: "Weekdays only",
      }),
    );
    expect(contact).toMatchObject({
      firstName: "Asha",
      lastName: "Rao",
      company: "Rao Studio",
      jobTitle: "",
      bio: "Weekdays only",
      phones: [{ number: "+91 98765 43210" }],
      emails: [{ address: "asha@example.com" }],
      website: "https://example.com",
      address: { street: "12 Lake Road, Pune", city: "" },
    });
    expect(contact).not.toHaveProperty("photo");
  });

  it("keeps the password as typed and maps WPA3 to WPA", () => {
    const [wifi] = published(
      pageOf({
        type: "wifi",
        ssid: "Cafe",
        password: " two words ",
        encryption: "SAE",
        hidden: true,
      }),
    );
    expect(wifi).toMatchObject({
      ssid: "Cafe",
      password: " two words ",
      security: "WPA",
      hidden: true,
    });
  });

  it("drops a password left over on an open network", () => {
    const [wifi] = published(
      pageOf({
        type: "wifi",
        ssid: "Open",
        password: "old",
        encryption: "nopass",
      }),
    );
    expect(wifi).toMatchObject({ password: "", security: "nopass" });
  });

  it("keeps enterprise Wi-Fi and unfinished forms static", () => {
    const unfinished: QRContentConfig[] = [
      { type: "wifi", ssid: "a", password: "b", encryption: "WPA2-EAP" },
      { type: "wifi", ssid: "a", password: "", encryption: "WPA" },
      { type: "vcard", firstName: " " },
      { type: "calendar-event", title: "Launch", startDate: "" },
      { type: "calendar-event", title: "Launch", startDate: "2027-01-05" },
    ];
    for (const config of unfinished) {
      expect(dynamicPlanFor(config.type, config)).toBeNull();
    }
  });

  it.each([
    [{ allDay: true }, "2027-01-05", ""],
    [{ allDay: true, endDate: "2027-01-07" }, "2027-01-05", "2027-01-07"],
    [{ startTime: "18:00" }, "2027-01-05T18:00", ""],
    [
      { startTime: "18:00", endTime: "20:00" },
      "2027-01-05T18:00",
      "2027-01-05T20:00",
    ],
    [
      { startTime: "18:00", endDate: "2027-01-06" },
      "2027-01-05T18:00",
      "2027-01-06T18:00",
    ],
  ])("writes the event's times (%o)", (times, start, end) => {
    const [event] = published(
      pageOf({
        type: "calendar-event",
        title: "Launch",
        startDate: "2027-01-05",
        timeZone: "Asia/Kolkata",
        location: "Pune",
        ...times,
      }),
    );
    expect(event).toMatchObject({
      start,
      end,
      timeZone: "Asia/Kolkata",
      address: "Pune",
    });
  });

  it("redirects to the address a web type encodes", () => {
    expect(
      dynamicPlanFor("instagram", { type: "instagram", username: "qrdx" }),
    ).toEqual({
      kind: "redirect",
      destination: "https://www.instagram.com/qrdx",
      source: "https://www.instagram.com/qrdx",
    });
    expect(
      dynamicPlanFor("instagram", { type: "instagram", username: "" }),
    ).toBeNull();
  });

  it("ignores another type's fields and changes with the details", () => {
    const card = { type: "vcard", firstName: "Asha" } as const;
    expect(dynamicPlanFor("wifi", card)).toBeNull();
    expect(dynamicPlanFor("vcard", card)?.source).not.toBe(
      dynamicPlanFor("vcard", { ...card, lastName: "Rao" })?.source,
    );
  });
});
