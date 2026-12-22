// A workspace's default look for the age gate's screen on codes that use one of
// its custom domains (table gate_branding): a logo and a button color.
// Client-safe and pure: the domains settings, the server action and the screen
// (./screen.ts) read these rules. A code's own logo wins over the default.

import { z } from "zod";
import { AGE_GATE_URL_MAX, isAgeGateUrl } from "./shared";

export interface GateBranding {
  /** An https image shown at the top when a code's gate has none of its own */
  logo: string | null;
  /** #rrggbb for the screen's buttons, checkbox and focus rings */
  accentColor: string | null;
}

/** The button label is white, so the color has to carry it (WCAG AA). */
export const GATE_ACCENT_MIN_CONTRAST = 4.5;

const HEX = /^#[0-9a-f]{6}$/;

const channels = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/** The contrast ratio of white text on `hex` (#rrggbb), 1 to 21. */
export function contrastWithWhite(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** A slightly darker shade of `hex`, for the buttons' hover. */
export function darkerShade(hex: string): string {
  return `#${channels(hex)
    .map((value) =>
      Math.round(value * 0.88)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export const gateBrandingSchema = z
  .object({
    logo: z
      .string()
      .trim()
      .max(
        AGE_GATE_URL_MAX,
        `The logo can be up to ${AGE_GATE_URL_MAX} characters`,
      )
      .refine((value) => !value || isAgeGateUrl(value, { image: true }), {
        message: "The logo needs a full https:// link",
      })
      .nullish()
      .transform((value) => (value ? new URL(value).href : null)),
    accentColor: z
      .string()
      .trim()
      .toLowerCase()
      .refine((value) => !value || HEX.test(value), {
        message: "The button color is a hex color such as #155dfc",
      })
      .refine(
        (value) =>
          !HEX.test(value) ||
          contrastWithWhite(value) >= GATE_ACCENT_MIN_CONTRAST,
        { message: "Pick a darker button color: its label is white" },
      )
      .nullish()
      .transform((value) => value || null),
  })
  .strict();

export type GateBrandingInput = z.input<typeof gateBrandingSchema>;

/** A parsed branding, or null when it sets nothing. Throws on invalid input. */
export function normalizeGateBranding(
  input: GateBrandingInput | null | undefined,
): GateBranding | null {
  if (!input) return null;
  const branding = gateBrandingSchema.parse(input);
  return branding.logo || branding.accentColor ? branding : null;
}

/**
 * A stored row as branding, or null. Each value is checked on its own, so one
 * that no longer passes the rules doesn't drop the other. Never throws.
 */
export function parseGateBranding(
  row: { logo?: unknown; accentColor?: unknown } | null | undefined,
): GateBranding | null {
  if (!row) return null;
  const logo = gateBrandingSchema.safeParse({ logo: row.logo });
  const accent = gateBrandingSchema.safeParse({ accentColor: row.accentColor });
  const branding = {
    logo: logo.success ? logo.data.logo : null,
    accentColor: accent.success ? accent.data.accentColor : null,
  };
  return branding.logo || branding.accentColor ? branding : null;
}
