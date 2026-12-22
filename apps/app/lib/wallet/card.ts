// What goes on a wallet pass, from a contact, event or coupon block. Both
// providers build their pass from this.

import type { ContactProps } from "@/lib/landing/blocks/contact";
import type { CouponProps } from "@/lib/landing/blocks/coupon-schema";
import { eventTimes } from "@/lib/landing/blocks/event-calendar";
import {
  type EventProps,
  toCalendarEvent,
} from "@/lib/landing/blocks/event-schema";

export interface WalletField {
  key: string;
  label: string;
  value: string;
}

export interface WalletCard {
  kind: "contact" | "event" | "coupon";
  organization: string;
  title: string;
  subtitle: string;
  /** The first field is the prominent one. */
  fields: WalletField[];
  barcode: { format: "qr" | "code128" | "ean13"; value: string };
  /** #rrggbb */
  background: string;
  foreground: string;
  /** ISO 8601 */
  startsAt?: string;
  expiresAt?: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
/** Keeps the Google Wallet save link short enough for browsers. */
const clip = (value: string, max = 120) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

function fields(entries: [string, string, string | undefined][]) {
  return entries.flatMap(([key, label, value]) =>
    value ? [{ key, label, value: clip(value) }] : [],
  );
}

/**
 * The card for a block, or null for other block types. `pageUrl` is what the
 * pass's QR code opens. Labels are English.
 */
export function walletCard(
  block: { type: string; props: unknown },
  {
    pageUrl,
    colors,
  }: {
    pageUrl: string;
    colors: { primary: string; primaryForeground: string };
  },
): WalletCard | null {
  const base = {
    background: HEX.test(colors.primary) ? colors.primary : "#0a0a0a",
    foreground: HEX.test(colors.primaryForeground)
      ? colors.primaryForeground
      : "#ffffff",
    barcode: { format: "qr" as const, value: pageUrl },
  };

  if (block.type === "contact") {
    const contact = block.props as ContactProps;
    const name =
      [contact.firstName, contact.lastName].filter(Boolean).join(" ") ||
      contact.company;
    if (!name) return null;
    return {
      ...base,
      kind: "contact",
      organization: clip(contact.company || name, 60),
      title: clip(name, 60),
      subtitle: clip(contact.jobTitle || contact.company, 60),
      fields: fields([
        ["phone", "Phone", contact.phones[0]?.number],
        ["email", "Email", contact.emails[0]?.address],
        ["website", "Website", contact.website],
      ]),
    };
  }

  if (block.type === "event") {
    const event = block.props as EventProps;
    const times = eventTimes(toCalendarEvent(event));
    const when = event.allDay
      ? event.start.slice(0, 10)
      : `${event.start.replace("T", " ")} (${event.timeZone})`;
    return {
      ...base,
      kind: "event",
      organization: clip(event.organizer || event.title, 60),
      title: clip(event.title, 60),
      subtitle: clip(event.venue, 60),
      fields: fields([
        ["when", "When", when],
        ["where", "Where", event.venue || event.address || event.onlineUrl],
        ["address", "Address", event.venue ? event.address : undefined],
      ]),
      ...(times.allDay
        ? {}
        : {
            startsAt: times.start.toISOString(),
            expiresAt: times.end.toISOString(),
          }),
    };
  }

  if (block.type === "coupon") {
    const coupon = block.props as CouponProps;
    return {
      ...base,
      kind: "coupon",
      organization: clip(coupon.headline, 60),
      title: clip(coupon.headline, 60),
      subtitle: "Coupon",
      // The till scans the coupon's barcode; without one, the QR opens the page.
      barcode:
        coupon.barcode === "none"
          ? base.barcode
          : {
              format: coupon.barcode,
              value: coupon.barcodeValue || coupon.code,
            },
      fields: fields([
        ["code", "Code", coupon.code],
        ["validUntil", "Valid until", coupon.validUntil],
      ]),
      // The last day ends latest in UTC-12, so no time zone loses the pass early.
      ...(coupon.validUntil
        ? {
            expiresAt: new Date(
              `${coupon.validUntil}T23:59:59-12:00`,
            ).toISOString(),
          }
        : {}),
    };
  }

  return null;
}
