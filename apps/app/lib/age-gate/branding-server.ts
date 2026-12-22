import "server-only";

import { customDomain, database as db, gateBranding } from "@repo/database";
import { and, eq } from "drizzle-orm";
import { recordAuditEvent } from "@/ee/audit-log/record";
import { HttpError } from "@/lib/error-response";
import { assertCan } from "@/lib/permissions-server";
import { getPlanForScope, getPlanLimits } from "@/lib/plans";
import type { ActiveScope } from "@/lib/scope";
import { type GateBranding, parseGateBranding } from "./branding";

// Reading and saving gate_branding (./branding.ts). Branding only changes how
// the gate looks, so a failed read, or a database without the table (the SQL
// not applied yet), shows the plain screen and never stops a visitor.

const COLUMNS = {
  logo: gateBranding.logo,
  accentColor: gateBranding.accentColor,
};

/** Postgres's undefined_table (42P01), however deeply the driver wraps it. */
function isMissingTable(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if ((current as { code?: unknown }).code === "42P01") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

let missingWarned = false;

function quietly(error: unknown): void {
  if (!isMissingTable(error)) {
    console.error("Age gate branding read failed:", error);
    return;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn(
      "Age gate: gate_branding doesn't exist yet (update the database schema). Screens use the plain style until it does.",
    );
  }
}

/**
 * The default look for a code's gate: that of the workspace which owns the
 * verified custom domain the code is on. Null for every other code. Only
 * gated codes on a custom domain cost a query.
 */
export async function gateBrandingForCode(code: {
  domainId: string | null;
}): Promise<GateBranding | null> {
  if (!code.domainId) return null;
  try {
    const [row] = await db
      .select(COLUMNS)
      .from(customDomain)
      .innerJoin(
        gateBranding,
        eq(gateBranding.organizationId, customDomain.organizationId),
      )
      .where(
        and(
          eq(customDomain.id, code.domainId),
          eq(customDomain.verified, true),
        ),
      )
      .limit(1);
    return parseGateBranding(row);
  } catch (error) {
    quietly(error);
    return null;
  }
}

/** The workspace's saved default, for its settings page. */
export async function getGateBranding(
  scope: ActiveScope,
): Promise<GateBranding | null> {
  try {
    const [row] = await db
      .select(COLUMNS)
      .from(gateBranding)
      .where(eq(gateBranding.organizationId, scope.organizationId))
      .limit(1);
    return parseGateBranding(row);
  } catch (error) {
    quietly(error);
    return null;
  }
}

/**
 * Saves or (with null) removes the workspace's default: owners and admins,
 * like the domains themselves. Setting it needs a plan with custom domains;
 * removing works on any plan, and a downgrade keeps what's set.
 */
export async function setGateBranding(
  scope: ActiveScope,
  branding: GateBranding | null,
): Promise<GateBranding | null> {
  assertCan(scope, "domains.manage");
  if (branding) {
    if (getPlanLimits(await getPlanForScope(scope)).customDomains <= 0) {
      throw new HttpError(
        402,
        "PLAN_REQUIRED",
        "Custom domains are part of Pro and Business.",
      );
    }
    const values = { ...branding, updatedAt: new Date() };
    await db
      .insert(gateBranding)
      .values({ organizationId: scope.organizationId, ...values })
      .onConflictDoUpdate({
        target: gateBranding.organizationId,
        set: values,
      });
  } else {
    await db
      .delete(gateBranding)
      .where(eq(gateBranding.organizationId, scope.organizationId));
  }
  recordAuditEvent(scope, { action: "domain.gate_branding_changed" });
  return branding;
}
