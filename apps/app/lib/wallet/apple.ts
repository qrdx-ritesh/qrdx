import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import forge from "node-forge";
import type { WalletCard } from "./card";
import { solidPng } from "./png";

// Apple Wallet (.pkpass): pass.json and images, a SHA-1 manifest of them, and
// a detached PKCS#7 signature of the manifest, zipped.

export interface AppleWalletConfig {
  passTypeIdentifier: string;
  teamIdentifier: string;
  /** PEM */
  certificate: string;
  privateKey: string;
  passphrase?: string;
  /** Apple's intermediate (WWDR) certificate, PEM */
  wwdrCertificate: string;
}

const STYLES = {
  contact: "generic",
  event: "eventTicket",
  coupon: "coupon",
} as const;

const BARCODES = {
  qr: "PKBarcodeFormatQR",
  code128: "PKBarcodeFormatCode128",
  // Wallet has no EAN-13; the same digits as Code 128.
  ean13: "PKBarcodeFormatCode128",
} as const;

const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

export function passJson(
  card: WalletCard,
  config: Pick<AppleWalletConfig, "passTypeIdentifier" | "teamIdentifier">,
  serialNumber: string,
) {
  const [first, ...rest] = card.fields;
  return {
    formatVersion: 1,
    passTypeIdentifier: config.passTypeIdentifier,
    teamIdentifier: config.teamIdentifier,
    serialNumber,
    organizationName: card.organization,
    description: card.title,
    logoText: card.organization,
    backgroundColor: rgb(card.background),
    foregroundColor: rgb(card.foreground),
    labelColor: rgb(card.foreground),
    barcodes: [
      {
        format: BARCODES[card.barcode.format],
        message: card.barcode.value,
        messageEncoding: "iso-8859-1",
      },
    ],
    ...(card.startsAt ? { relevantDate: card.startsAt } : {}),
    ...(card.expiresAt ? { expirationDate: card.expiresAt } : {}),
    [STYLES[card.kind]]: {
      primaryFields: [{ key: "title", value: card.title }],
      secondaryFields: first ? [first] : [],
      auxiliaryFields: rest,
    },
  };
}

function sign(manifest: Uint8Array, config: AppleWalletConfig): Uint8Array {
  const certificate = forge.pki.certificateFromPem(config.certificate);
  const key = config.passphrase
    ? forge.pki.decryptRsaPrivateKey(config.privateKey, config.passphrase)
    : forge.pki.privateKeyFromPem(config.privateKey);
  if (!key) throw new Error("The Apple Wallet private key couldn't be read");
  const signed = forge.pkcs7.createSignedData();
  signed.content = forge.util.createBuffer(
    Buffer.from(manifest).toString("binary"),
  );
  signed.addCertificate(certificate);
  signed.addCertificate(forge.pki.certificateFromPem(config.wwdrCertificate));
  signed.addSigner({
    key,
    certificate,
    digestAlgorithm: forge.pki.oids.sha256 as string,
    authenticatedAttributes: [
      {
        type: forge.pki.oids.contentType as string,
        value: forge.pki.oids.data,
      },
      { type: forge.pki.oids.messageDigest as string },
      // node-forge takes a Date here and encodes it; its types say string.
      {
        type: forge.pki.oids.signingTime as string,
        value: new Date() as unknown as string,
      },
    ],
  });
  signed.sign({ detached: true });
  return Buffer.from(forge.asn1.toDer(signed.toAsn1()).getBytes(), "binary");
}

export function buildApplePass(
  card: WalletCard,
  config: AppleWalletConfig,
  serialNumber: string,
): Uint8Array<ArrayBuffer> {
  const files: Record<string, Uint8Array> = {
    "pass.json": strToU8(JSON.stringify(passJson(card, config, serialNumber))),
    "icon.png": solidPng(29, card.background),
    "icon@2x.png": solidPng(58, card.background),
  };
  const manifest = strToU8(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(files).map(([name, bytes]) => [
          name,
          createHash("sha1").update(bytes).digest("hex"),
        ]),
      ),
    ),
  );
  return zipSync({
    ...files,
    "manifest.json": manifest,
    signature: sign(manifest, config),
  }) as Uint8Array<ArrayBuffer>;
}
