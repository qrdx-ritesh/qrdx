import { createSign } from "node:crypto";
import type { WalletCard } from "./card";

// Google Wallet: a signed "save" link carrying a generic pass, so nothing has
// to be created through Google's API first.

export interface GoogleWalletConfig {
  issuerId: string;
  serviceAccountEmail: string;
  /** PEM */
  privateKey: string;
}

const BARCODES = {
  qr: "QR_CODE",
  code128: "CODE_128",
  ean13: "EAN_13",
} as const;

const localized = (value: string) => ({
  defaultValue: { language: "en-US", value },
});

export function googleWalletObject(
  card: WalletCard,
  issuerId: string,
  serialNumber: string,
) {
  return {
    id: `${issuerId}.${serialNumber}`,
    classId: `${issuerId}.qrdx-${card.kind}`,
    cardTitle: localized(card.organization),
    header: localized(card.title),
    ...(card.subtitle ? { subheader: localized(card.subtitle) } : {}),
    hexBackgroundColor: card.background,
    barcode: {
      type: BARCODES[card.barcode.format],
      value: card.barcode.value,
    },
    textModulesData: card.fields.map((field) => ({
      id: field.key,
      header: field.label,
      body: field.value,
    })),
    ...(card.expiresAt
      ? { validTimeInterval: { end: { date: card.expiresAt } } }
      : {}),
  };
}

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export function googleWalletSaveUrl(
  card: WalletCard,
  config: GoogleWalletConfig,
  serialNumber: string,
  { origin, now = new Date() }: { origin: string; now?: Date },
): string {
  const object = googleWalletObject(card, config.issuerId, serialNumber);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: config.serviceAccountEmail,
    aud: "google",
    typ: "savetowallet",
    iat: Math.floor(now.getTime() / 1000),
    origins: [origin],
    payload: {
      genericClasses: [{ id: object.classId }],
      genericObjects: [object],
    },
  })}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(config.privateKey, "base64url");
  return `https://pay.google.com/gp/v/save/${unsigned}.${signature}`;
}
