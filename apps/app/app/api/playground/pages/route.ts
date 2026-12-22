import { createLandingPage } from "@/actions/landing-pages";
import { getQrCode } from "@/actions/qr-codes";
import { actionRoute } from "@/lib/widget-routes/server";

/**
 * The Dynamic toggle's hosted page for a contact, a Wi-Fi network or an
 * event (components/editor/type-dynamic-toggle.tsx). Runs createLandingPage,
 * so the session, validation, rate limit, plan limits and audit record are
 * the action's, then answers with the page's code.
 */
export function POST(req: Request) {
  const locale = new URL(req.url).searchParams.get("locale") ?? undefined;
  return actionRoute(
    req,
    async (body) => {
      const created = await createLandingPage(
        body as Parameters<typeof createLandingPage>[0],
        locale,
      );
      if (!created.success) return created;
      const code = await getQrCode(created.data.codeId, locale);
      if (!code.success) return code;
      return {
        success: true as const,
        data: { ...code.data, pageId: created.data.pageId },
      };
    },
    { created: true },
  );
}
