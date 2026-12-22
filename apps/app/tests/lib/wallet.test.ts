import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { unzipSync } from "fflate";
import forge from "node-forge";
import { describe, expect, it } from "vitest";
import { contactSchema } from "@/lib/landing/blocks/contact";
import { couponSchema } from "@/lib/landing/blocks/coupon-schema";
import { eventSchema } from "@/lib/landing/blocks/event-schema";
import { buildApplePass } from "@/lib/wallet/apple";
import { walletCard } from "@/lib/wallet/card";
import { googleWalletSaveUrl } from "@/lib/wallet/google";
import { readPem } from "@/lib/wallet/pem";

const options = {
  pageUrl: "https://qrdx.dev/q/abc1234",
  colors: { primary: "#112233", primaryForeground: "#ffffff" },
};
const contact = walletCard(
  {
    type: "contact",
    props: contactSchema.parse({
      firstName: "Asha",
      lastName: "Rao",
      jobTitle: "Designer",
      company: "Example Co.",
      emails: [{ id: "e1", address: "asha@example.com" }],
    }),
  },
  options,
);

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
});

function selfSigned(): string {
  const certificate = forge.pki.createCertificate();
  certificate.publicKey = forge.pki.publicKeyFromPem(publicKey);
  certificate.serialNumber = "01";
  certificate.validity.notBefore = new Date("2026-01-01");
  certificate.validity.notAfter = new Date("2040-01-01");
  const name = [{ name: "commonName", value: "Test pass certificate" }];
  certificate.setSubject(name);
  certificate.setIssuer(name);
  certificate.sign(
    forge.pki.privateKeyFromPem(privateKey),
    forge.md.sha256.create(),
  );
  return forge.pki.certificateToPem(certificate);
}

describe("walletCard", () => {
  it("builds a contact card whose QR code opens the page", () => {
    expect(contact).toMatchObject({
      kind: "contact",
      title: "Asha Rao",
      organization: "Example Co.",
      barcode: { format: "qr", value: options.pageUrl },
      background: "#112233",
    });
    expect(contact?.fields.map((field) => field.key)).toEqual(["email"]);
  });

  it("dates an event in its own time zone", () => {
    const card = walletCard(
      {
        type: "event",
        props: eventSchema.parse({
          title: "Launch",
          start: "2027-01-10T19:00",
          end: "2027-01-10T21:00",
          timeZone: "Asia/Kolkata",
        }),
      },
      options,
    );
    expect(card?.startsAt).toBe("2027-01-10T13:30:00.000Z");
    expect(card?.expiresAt).toBe("2027-01-10T15:30:00.000Z");
  });

  it("uses a coupon's own barcode and keeps its last day", () => {
    const card = walletCard(
      {
        type: "coupon",
        props: couponSchema.parse({
          headline: "20% off",
          code: "SAVE20",
          validUntil: "2027-03-31",
        }),
      },
      options,
    );
    expect(card?.barcode).toEqual({ format: "code128", value: "SAVE20" });
    expect(card?.expiresAt).toBe("2027-04-01T11:59:59.000Z");
  });

  it("has no card for other blocks or a nameless contact", () => {
    expect(walletCard({ type: "text", props: {} }, options)).toBeNull();
    expect(
      walletCard({ type: "contact", props: contactSchema.parse({}) }, options),
    ).toBeNull();
  });
});

describe("buildApplePass", () => {
  it("zips the pass with a manifest of hashes and a signature", () => {
    const certificate = selfSigned();
    const files = unzipSync(
      buildApplePass(
        contact as NonNullable<typeof contact>,
        {
          passTypeIdentifier: "pass.com.example.card",
          teamIdentifier: "TEAM123456",
          certificate,
          privateKey,
          wwdrCertificate: certificate,
        },
        "serial-1",
      ),
    );
    expect(Object.keys(files).sort()).toEqual([
      "icon.png",
      "icon@2x.png",
      "manifest.json",
      "pass.json",
      "signature",
    ]);
    const text = (name: string) => Buffer.from(files[name] as Uint8Array);
    expect(JSON.parse(text("pass.json").toString())).toMatchObject({
      passTypeIdentifier: "pass.com.example.card",
      serialNumber: "serial-1",
      backgroundColor: "rgb(17, 34, 51)",
    });
    const manifest = JSON.parse(text("manifest.json").toString());
    for (const name of ["pass.json", "icon.png", "icon@2x.png"]) {
      expect(manifest[name]).toBe(
        createHash("sha1").update(text(name)).digest("hex"),
      );
    }
    const signed = forge.pkcs7.messageFromAsn1(
      forge.asn1.fromDer(text("signature").toString("binary")),
    ) as forge.pkcs7.PkcsSignedData;
    expect(signed.certificates).toHaveLength(2);
  });
});

describe("googleWalletSaveUrl", () => {
  it("signs a save link with the pass in it", () => {
    const url = googleWalletSaveUrl(
      contact as NonNullable<typeof contact>,
      {
        issuerId: "3388",
        serviceAccountEmail: "wallet@example.iam.gserviceaccount.com",
        privateKey,
      },
      "serial-1",
      { origin: "https://qrdx.dev", now: new Date("2026-12-22T00:00:00Z") },
    );
    const jwt = url.replace("https://pay.google.com/gp/v/save/", "");
    const [header, payload, signature] = jwt.split(".") as [
      string,
      string,
      string,
    ];
    expect(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims.payload.genericObjects[0]).toMatchObject({
      id: "3388.serial-1",
      classId: "3388.qrdx-contact",
      barcode: { type: "QR_CODE", value: options.pageUrl },
    });
  });
});

describe("readPem", () => {
  it("reads a PEM with escaped newlines or in base64", () => {
    const pem = "-----BEGIN X-----\nabc\n-----END X-----";
    expect(readPem(pem.replaceAll("\n", "\\n"))).toBe(pem);
    expect(readPem(Buffer.from(pem).toString("base64"))).toBe(pem);
  });
});
