// Two-way contact exchange on vCard Plus pages: a visitor sends their own
// details back. It's a form with fixed fields on the contact block, so it uses
// the form pipeline as is (POST /api/forms/<pageId>, the response inbox,
// form.submitted webhooks and the CRM syncs).

import type { FormField } from "./blocks/form-fields";

/** English labels: stored with each response and shown in the owner's inbox. */
export const CONTACT_EXCHANGE_FIELDS: FormField[] = [
  {
    id: "name",
    type: "text",
    label: "Name",
    required: true,
    multiline: false,
    maxLength: 120,
  },
  { id: "email", type: "email", label: "Email", required: true },
  { id: "phone", type: "phone", label: "Phone", required: false },
  {
    id: "company",
    type: "text",
    label: "Company",
    required: false,
    multiline: false,
    maxLength: 100,
  },
  {
    id: "note",
    type: "text",
    label: "Note",
    required: false,
    multiline: true,
    maxLength: 500,
  },
];

export const CONTACT_EXCHANGE_TITLE = "Contact exchange";

interface PageBlock {
  id: string;
  type: string;
  props: unknown;
  hidden?: boolean;
}

export interface ResponseForm {
  id: string;
  title: string;
  hidden: boolean;
  fields: FormField[];
}

/** The fields a block collects, or null when it takes no responses. */
export function responseFields(block: PageBlock): FormField[] | null {
  if (block.type === "form") {
    return (block.props as { fields: FormField[] }).fields;
  }
  if (
    block.type === "contact" &&
    (block.props as { exchange?: boolean }).exchange
  ) {
    return CONTACT_EXCHANGE_FIELDS;
  }
  return null;
}

/** Every block of a page that takes responses, in page order. */
export function responseForms(blocks: PageBlock[]): ResponseForm[] {
  let formCount = 0;
  return blocks.flatMap((block) => {
    const fields = responseFields(block);
    if (!fields) return [];
    let title = CONTACT_EXCHANGE_TITLE;
    if (block.type === "form") {
      formCount += 1;
      title = (block.props as { title?: string }).title || `Form ${formCount}`;
    }
    return [{ id: block.id, title, hidden: Boolean(block.hidden), fields }];
  });
}
