"use client";

import { CloseCircle, ProfileAdd } from "iconsax-reactjs";
import { useId, useRef } from "react";
import { buttonClass } from "@/components/landing/block-kit";
import { FormClient, type FormClientText } from "./form-client";
import type { FormField } from "./form-fields";

/** "Share your contact" and the dialog with the visitor's own details. */
export function ContactExchange({
  text,
  fields,
  formText,
  blockId,
  pageId,
  qrCodeId,
  live,
  demo,
  shapeClassName,
}: {
  text: {
    button: string;
    title: string;
    note: string;
    send: string;
    thanks: string;
    close: string;
  };
  fields: FormField[];
  formText: FormClientText;
  blockId: string;
  pageId: string | null;
  qrCodeId: string | null;
  live: boolean;
  demo?: boolean;
  shapeClassName?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button
        className={buttonClass("outline", shapeClassName)}
        data-lp-block={blockId}
        data-lp-target="exchange"
        onClick={() => dialog.current?.showModal()}
        type="button"
      >
        <ProfileAdd aria-hidden="true" className="size-4" />
        {text.button}
      </button>
      {/* Inside the block, not portalled, so it keeps the page's theme. */}
      <dialog
        aria-labelledby={titleId}
        className="m-auto max-h-[90dvh] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto rounded-(--lp-radius) bg-(--lp-bg) p-5 text-left text-(--lp-fg) shadow-xl backdrop:bg-black/50"
        ref={dialog}
      >
        <div className="mb-4 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold" id={titleId}>
              {text.title}
            </h2>
            <p className="mt-1 text-sm opacity-75">{text.note}</p>
          </div>
          <button
            aria-label={text.close}
            className="flex size-9 shrink-0 items-center justify-center rounded-full hover:bg-(--lp-fg)/5"
            onClick={() => dialog.current?.close()}
            type="button"
          >
            <CloseCircle aria-hidden="true" className="size-5" />
          </button>
        </div>
        <FormClient
          blockId={blockId}
          demo={demo}
          fields={fields}
          live={live}
          pageId={pageId}
          qrCodeId={qrCodeId}
          shapeClassName={shapeClassName}
          submitLabel={text.send}
          successMessage={text.thanks}
          text={formText}
        />
      </dialog>
    </>
  );
}
