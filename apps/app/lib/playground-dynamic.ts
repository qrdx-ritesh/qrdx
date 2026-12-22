// The playground's Dynamic switch for types other than a website address
// (components/editor/type-dynamic-toggle.tsx). A type that is a web address
// (WhatsApp, Google Drive, an app store listing…) sits behind a redirect.
// Contacts, Wi-Fi and calendar events are written into the code itself, so
// their dynamic form is a hosted page made from the fields, which the code
// opens. Pure, so the tests use it as is.

import {
  dynamicDestination,
  isDynamicContentType,
} from "@/lib/dynamic-content";
import type {
  CalendarEventContent,
  ContentType,
  QRContentConfig,
  VCardContent,
  WifiContent,
} from "@/types/qr-content";
import { normalizeWebUrl } from "@/utils/qr-content-encoder";

/** Types whose dynamic form is a hosted page, and that page's type. */
export const PAGE_FOR_CONTENT_TYPE = {
  vcard: "vcard",
  wifi: "wifi",
  "calendar-event": "event",
} as const satisfies Partial<Record<ContentType, string>>;

export type PageContentType = keyof typeof PAGE_FOR_CONTENT_TYPE;

export const isPageContentType = (type: ContentType): type is PageContentType =>
  Object.hasOwn(PAGE_FOR_CONTENT_TYPE, type);

/** True when the type has a Dynamic switch besides the website form's. */
export const hasTypeDynamic = (type: ContentType) =>
  type !== "url" && (isPageContentType(type) || isDynamicContentType(type));

/** What createLandingPage takes to make the page (without the design). */
export interface DynamicPageDraft {
  type: (typeof PAGE_FOR_CONTENT_TYPE)[PageContentType];
  title: string;
  blocks: {
    type: "contact" | "wifi" | "event";
    props: Record<string, unknown>;
  }[];
}

export type DynamicPlan =
  | { kind: "redirect"; destination: string; source: string }
  | { kind: "page"; page: DynamicPageDraft; source: string };

const text = (value: string | undefined) => value?.trim() ?? "";
const webUrl = (value: string | undefined) =>
  text(value) ? normalizeWebUrl(text(value)) : "";

/** A short fingerprint, so no password or contact sits in storage twice. */
function fingerprint(value: string): string {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return `page:${(hash >>> 0).toString(36)}:${value.length}`;
}

function contactPage(card: VCardContent): DynamicPageDraft | null {
  const firstName = text(card.firstName);
  if (!firstName) return null;
  const lastName = text(card.lastName);
  const phone = text(card.phone);
  const email = text(card.email);
  return {
    type: "vcard",
    title: [firstName, lastName].filter(Boolean).join(" ").slice(0, 100),
    blocks: [
      {
        type: "contact",
        props: {
          firstName,
          lastName,
          company: text(card.organization),
          bio: text(card.note),
          phones: phone ? [{ type: "mobile", number: phone }] : [],
          emails: email ? [{ type: "work", address: email }] : [],
          website: webUrl(card.url),
          address: { street: text(card.address) },
        },
      },
    ],
  };
}

function wifiPage(wifi: WifiContent): DynamicPageDraft | null {
  const ssid = text(wifi.ssid);
  // An enterprise network's sign-in has no place on a guest page.
  if (!ssid || wifi.encryption === "WPA2-EAP") return null;
  const open = wifi.encryption === "nopass";
  // Not trimmed: spaces can be part of a password.
  const password = open ? "" : (wifi.password ?? "");
  if (!(open || password)) return null;
  return {
    type: "wifi",
    title: ssid.slice(0, 100),
    blocks: [
      {
        type: "wifi",
        props: {
          ssid,
          password,
          security: wifi.encryption === "WEP" || open ? wifi.encryption : "WPA",
          hidden: Boolean(wifi.hidden),
          showSteps: true,
        },
      },
    ],
  };
}

/** "YYYY-MM-DDTHH:mm", or the date alone for a whole-day event. */
function eventTimes(event: CalendarEventContent) {
  const startDate = text(event.startDate);
  const endDate = text(event.endDate);
  if (event.allDay) return { start: startDate, end: endDate };
  const startTime = text(event.startTime);
  if (!(startDate && startTime)) return null;
  const endTime = text(event.endTime);
  let end = "";
  if (endTime) end = `${endDate || startDate}T${endTime}`;
  else if (endDate && endDate !== startDate) end = `${endDate}T${startTime}`;
  return { start: `${startDate}T${startTime}`, end };
}

function eventPage(event: CalendarEventContent): DynamicPageDraft | null {
  const title = text(event.title);
  const times = eventTimes(event);
  if (!(title && times?.start)) return null;
  return {
    type: "event",
    title: title.slice(0, 100),
    blocks: [
      {
        type: "event",
        props: {
          title,
          description: text(event.description),
          ...times,
          allDay: Boolean(event.allDay),
          timeZone: text(event.timeZone) || "UTC",
          address: text(event.location),
          onlineUrl: webUrl(event.url),
        },
      },
    ],
  };
}

/**
 * What Dynamic would make for the form as it stands, or null while the form
 * isn't complete enough (or the type has no dynamic form).
 */
export function dynamicPlanFor(
  type: ContentType,
  config: QRContentConfig | null | undefined,
): DynamicPlan | null {
  if (!config || config.type !== type) return null;
  if (isPageContentType(type)) {
    let page: DynamicPageDraft | null = null;
    if (config.type === "vcard") page = contactPage(config);
    else if (config.type === "wifi") page = wifiPage(config);
    else if (config.type === "calendar-event") page = eventPage(config);
    return page
      ? { kind: "page", page, source: fingerprint(JSON.stringify(page)) }
      : null;
  }
  if (type === "url" || !isDynamicContentType(type)) return null;
  const { type: _type, ...fields } = config;
  const result = dynamicDestination(
    type,
    fields as unknown as Record<string, string>,
  );
  return result.ok
    ? { kind: "redirect", destination: result.url, source: result.url }
    : null;
}
