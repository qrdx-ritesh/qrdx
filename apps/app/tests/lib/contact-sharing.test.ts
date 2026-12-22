import { describe, expect, it, vi } from "vitest";
import { contactSchema } from "@/lib/landing/blocks/contact";
import { validateAnswers } from "@/lib/landing/blocks/form-fields";
import {
  CONTACT_EXCHANGE_FIELDS,
  responseFields,
  responseForms,
} from "@/lib/landing/contact-exchange";
import { drawBackground, emailSignature } from "@/lib/landing/share-assets";

const contactBlock = (exchange: boolean) => ({
  id: "c1",
  type: "contact",
  props: contactSchema.parse({ firstName: "Asha", exchange }),
});

describe("contact exchange", () => {
  it("is off unless the owner turns it on", () => {
    expect(contactSchema.parse({}).exchange).toBe(false);
    expect(responseFields(contactBlock(false))).toBeNull();
    expect(responseFields(contactBlock(true))).toBe(CONTACT_EXCHANGE_FIELDS);
  });

  it("lists the card beside the page's forms", () => {
    const forms = responseForms([
      contactBlock(true),
      { id: "f1", type: "form", props: { fields: [] } },
      { id: "t1", type: "text", props: {} },
    ]);
    expect(forms.map(({ id, title }) => [id, title])).toEqual([
      ["c1", "Contact exchange"],
      ["f1", "Form 1"],
    ]);
  });

  it("needs a name and an email", () => {
    expect(validateAnswers(CONTACT_EXCHANGE_FIELDS, {})).toMatchObject({
      success: false,
      errors: { name: expect.any(String), email: expect.any(String) },
    });
    expect(
      validateAnswers(CONTACT_EXCHANGE_FIELDS, {
        name: "Ravi",
        email: "ravi@example.com",
      }).success,
    ).toBe(true);
  });
});

describe("emailSignature", () => {
  it("escapes the owner's text and links a hosted QR image", () => {
    const { html, text } = emailSignature(
      contactSchema.parse({
        firstName: "<b>Asha</b>",
        company: 'A & "B"',
      }),
      "https://qrdx.dev/q/abc1234",
      "Save my contact",
    );
    expect(html).toContain("&lt;b&gt;Asha&lt;/b&gt;");
    expect(html).toContain("A &amp; &quot;B&quot;");
    expect(html).toContain("/api/v1/qr?data=");
    expect(html).not.toContain("<b>");
    expect(text).toContain("https://qrdx.dev/q/abc1234");
  });
});

describe("drawBackground", () => {
  it("draws the name, the role and every dark module inside the frame", () => {
    const fillRect = vi.fn();
    const fillText = vi.fn();
    drawBackground(
      { fillRect, fillText } as unknown as CanvasRenderingContext2D,
      {
        name: "Asha Rao",
        role: "Designer",
        modules: [
          [true, false],
          [false, true],
        ],
        background: "#000000",
        foreground: "#ffffff",
      },
    );
    expect(fillText.mock.calls.map((call) => call[0])).toEqual([
      "Asha Rao",
      "Designer",
    ]);
    // Background, the code's white card and two modules.
    expect(fillRect).toHaveBeenCalledTimes(4);
    for (const [x, y, width, height] of fillRect.mock.calls) {
      expect(x + width).toBeLessThanOrEqual(1920);
      expect(y + height).toBeLessThanOrEqual(1080);
    }
  });
});
