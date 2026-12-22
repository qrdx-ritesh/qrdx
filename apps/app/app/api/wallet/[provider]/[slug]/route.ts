import { createHash } from "node:crypto";
import { createRateLimiter, slidingWindow } from "@repo/rate-limit";
import type { NextRequest } from "next/server";
import { CUSTOM_DOMAIN_HEADER } from "@/app/(app)/dashboard/domains/_lib/hostname";
import { loadPublicPage } from "@/app/(app)/p/_lib/public-page";
import { checkPageLifecycle } from "@/lib/redirect/lifecycle";
import { getClientIp } from "@/lib/request-guards";
import { isGeneratedSlug, shortLinkUrl } from "@/lib/short-links";
import { buildApplePass } from "@/lib/wallet/apple";
import { walletCard } from "@/lib/wallet/card";
import { appleWalletConfig, googleWalletConfig } from "@/lib/wallet/config";
import { googleWalletSaveUrl } from "@/lib/wallet/google";

// "Add to Wallet" on hosted pages:
// /api/wallet/<apple|google>/<page id or code slug>?b=<block id>
// for contact, event and coupon blocks. Apple answers with a .pkpass file,
// Google with a redirect to its signed save link.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ipLimiter = createRateLimiter({ limiter: slidingWindow(20, "60 s") });

function text(status: number, message: string) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string; slug: string }> },
) {
  const { provider, slug } = await params;
  const apple = provider === "apple" ? appleWalletConfig() : null;
  const google = provider === "google" ? googleWalletConfig() : null;
  if (!(apple || google)) return text(404, "Wallet passes aren't available.");

  const ip = getClientIp(request);
  if (ip !== "unknown") {
    try {
      const { success } = await ipLimiter.limit(`wallet:ip:${ip}`);
      if (!success) {
        return text(429, "Too many requests. Please try again in a minute.");
      }
    } catch {
      // Never block downloads because the limiter is down.
    }
  }

  const customDomainId = request.headers.get(CUSTOM_DOMAIN_HEADER);
  const page = await loadPublicPage(
    isGeneratedSlug(slug) ? { slug } : { pageId: slug },
    customDomainId,
  ).catch((error: unknown) => {
    console.error("Wallet page lookup failed:", error);
    return undefined;
  });
  if (page === undefined) return text(503, "Please try again.");
  if (!page || page.notReady) return text(404, "Pass not found.");
  // Password, schedule and pause rules apply to the pass too.
  if ((await checkPageLifecycle(page.code)).action !== "allow") {
    return text(403, "This pass is not available.");
  }

  const blockId = request.nextUrl.searchParams.get("b");
  const block = page.content.blocks.find(
    (candidate) => candidate.id === blockId && !candidate.hidden,
  );
  const card =
    block &&
    walletCard(block, {
      pageUrl: shortLinkUrl(
        page.code.slug,
        customDomainId ? request.headers.get("host") : null,
      ),
      colors: page.content.theme.colors,
    });
  if (!(block && card)) return text(404, "Pass not found.");

  // One pass per block: adding it again updates it instead of duplicating it.
  const serial = createHash("sha256")
    .update(`${page.page.id}:${block.id}`)
    .digest("hex")
    .slice(0, 32);

  try {
    if (google) {
      const url = googleWalletSaveUrl(card, google, serial, {
        origin: new URL(
          card.barcode.format === "qr" ? card.barcode.value : request.url,
        ).origin,
      });
      return new Response(null, {
        status: 302,
        headers: { Location: url, "Cache-Control": "no-store" },
      });
    }
    return new Response(
      buildApplePass(card, apple as NonNullable<typeof apple>, serial),
      {
        headers: {
          "Content-Type": "application/vnd.apple.pkpass",
          "Content-Disposition": `attachment; filename="${card.kind}.pkpass"`,
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex",
        },
      },
    );
  } catch (error) {
    console.error("Wallet pass failed:", error);
    return text(500, "The pass couldn't be made. Please try again later.");
  }
}
