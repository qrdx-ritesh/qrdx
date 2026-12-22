// Sharing assets for a vCard Plus page, made in the browser: an email
// signature and a 1920×1080 video call background, each with the page's code.

import { buildQrImageUrl, qrOptionsSchema } from "@/lib/qr-image-url";
import type { ContactProps } from "./blocks/contact";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, (char) => ESCAPES[char] as string);

export function cardName(contact: ContactProps): string {
  return (
    [contact.firstName, contact.lastName].filter(Boolean).join(" ") ||
    contact.company
  );
}

export function cardRole(contact: ContactProps): string {
  const name = cardName(contact);
  return [contact.jobTitle, contact.company]
    .filter((part) => part && part !== name)
    .join(" · ");
}

/**
 * A table with inline styles, which mail clients keep. The QR code is a hosted
 * image (the public image API): many clients drop embedded data images.
 */
export function emailSignature(
  contact: ContactProps,
  shareUrl: string,
  scanLabel: string,
): { html: string; text: string } {
  const qr = buildQrImageUrl(
    qrOptionsSchema.parse({ data: shareUrl, size: 240, margin: 1 }),
    "png",
  );
  const phone = contact.phones[0]?.number;
  const email = contact.emails[0]?.address;
  const lines = [
    cardName(contact),
    cardRole(contact),
    phone,
    email,
    contact.website,
  ].filter((line): line is string => Boolean(line));
  const link = (href: string, label: string) =>
    `<a href="${escapeHtml(href)}" style="color:#444444;text-decoration:none">${escapeHtml(label)}</a>`;
  const rows = [
    cardName(contact) &&
      `<strong style="font-size:16px;color:#111111">${escapeHtml(cardName(contact))}</strong>`,
    cardRole(contact) && escapeHtml(cardRole(contact)),
    phone && link(`tel:${phone.replace(/[^\d+]/g, "")}`, phone),
    email && link(`mailto:${email}`, email),
    contact.website && link(contact.website, contact.website),
    link(shareUrl, scanLabel),
  ].filter(Boolean);
  return {
    html: `<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#444444"><tr><td style="padding-right:14px;vertical-align:top"><a href="${escapeHtml(shareUrl)}"><img src="${escapeHtml(qr)}" width="96" height="96" alt="QR code for my contact card" style="display:block;border:0"></a></td><td style="vertical-align:top">${rows.join("<br>")}</td></tr></table>`,
    text: [...lines, shareUrl].join("\n"),
  };
}

export const BACKGROUND_SIZE = { width: 1920, height: 1080 } as const;

/**
 * Where things go: the person is in the middle of the frame, so the name sits
 * top left and the code top right.
 */
export const BACKGROUND_LAYOUT = {
  margin: 80,
  card: 320,
  /** White space around the code inside its card */
  padding: 24,
  textWidth: 900,
} as const;

/** Draws the background; `modules` is the code's matrix (qrdx getQRSymbol). */
export function drawBackground(
  ctx: CanvasRenderingContext2D,
  {
    name,
    role,
    modules,
    background,
    foreground,
  }: {
    name: string;
    role: string;
    modules: boolean[][];
    background: string;
    foreground: string;
  },
): void {
  const { width, height } = BACKGROUND_SIZE;
  const { margin, card, padding, textWidth } = BACKGROUND_LAYOUT;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = foreground;
  ctx.textBaseline = "top";
  ctx.font = "700 72px system-ui, sans-serif";
  ctx.fillText(name, margin, margin, textWidth);
  ctx.font = "400 40px system-ui, sans-serif";
  ctx.fillText(role, margin, margin + 96, textWidth);

  const x = width - margin - card;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, margin, card, card);
  // Whole pixels per module, centered, so the code stays sharp.
  const cell = Math.floor((card - padding * 2) / modules.length);
  const offset = Math.floor((card - cell * modules.length) / 2);
  ctx.fillStyle = "#000000";
  modules.forEach((row, r) => {
    row.forEach((dark, c) => {
      if (dark) {
        ctx.fillRect(
          x + offset + c * cell,
          margin + offset + r * cell,
          cell,
          cell,
        );
      }
    });
  });
}
