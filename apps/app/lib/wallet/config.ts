import "server-only";

import { env } from "@/env";
import type { AppleWalletConfig } from "./apple";
import type { GoogleWalletConfig } from "./google";
import { readPem } from "./pem";

/** Null until every Apple Wallet variable is set. */
export function appleWalletConfig(): AppleWalletConfig | null {
  const passTypeIdentifier = env.APPLE_WALLET_PASS_TYPE_ID;
  const teamIdentifier = env.APPLE_WALLET_TEAM_ID;
  const certificate = env.APPLE_WALLET_CERTIFICATE;
  const privateKey = env.APPLE_WALLET_PRIVATE_KEY;
  const wwdr = env.APPLE_WALLET_WWDR_CERTIFICATE;
  if (
    !(passTypeIdentifier && teamIdentifier && certificate && privateKey && wwdr)
  ) {
    return null;
  }
  return {
    passTypeIdentifier,
    teamIdentifier,
    certificate: readPem(certificate),
    privateKey: readPem(privateKey),
    passphrase: env.APPLE_WALLET_KEY_PASSPHRASE,
    wwdrCertificate: readPem(wwdr),
  };
}

/** Null until every Google Wallet variable is set. */
export function googleWalletConfig(): GoogleWalletConfig | null {
  const issuerId = env.GOOGLE_WALLET_ISSUER_ID;
  const serviceAccountEmail = env.GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL;
  const privateKey = env.GOOGLE_WALLET_PRIVATE_KEY;
  if (!(issuerId && serviceAccountEmail && privateKey)) return null;
  return { issuerId, serviceAccountEmail, privateKey: readPem(privateKey) };
}
