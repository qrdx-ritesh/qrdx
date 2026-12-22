import { Wallet } from "iconsax-reactjs";
import type { BlockRenderContext } from "@/lib/landing/registry";
import { buttonClass, buttonShapeClass } from "./block-kit";

/**
 * "Add to Apple Wallet" / "Add to Google Wallet" for a saved, live page, for
 * the wallets this deployment has keys for (/api/wallet).
 */
export function WalletButtons({
  blockId,
  context,
  text,
}: {
  blockId: string;
  context: BlockRenderContext;
  text: { apple: string; google: string };
}) {
  const { wallet, pageId, mode, demo } = context;
  if (!(wallet && pageId) || mode !== "live" || demo) return null;
  const providers = (["apple", "google"] as const).filter(
    (provider) => wallet[provider],
  );
  return providers.map((provider) => (
    <a
      className={buttonClass("outline", buttonShapeClass(context.theme))}
      data-lp-block={blockId}
      data-lp-target={`wallet-${provider}`}
      href={`/api/wallet/${provider}/${encodeURIComponent(pageId)}?b=${encodeURIComponent(blockId)}`}
      key={provider}
      rel="nofollow"
    >
      <Wallet aria-hidden="true" className="size-4" />
      {text[provider]}
    </a>
  ));
}
