import type { useTranslations } from "next-intl";
import type { FormClientText } from "./form-client";
import type { FormErrorText } from "./form-fields";

/** FormClient's words, in the visitor's language. */
export function formClientText(
  t: ReturnType<typeof useTranslations<"scanPages.hosted.form">>,
): FormClientText {
  // Raw: FormClient fills the {max} placeholders itself.
  const error = (key: keyof FormErrorText) => t.raw(`errors.${key}`) as string;
  return {
    errors: {
      required: error("required"),
      consentRequired: error("consentRequired"),
      enterText: error("enterText"),
      tooLong: error("tooLong"),
      email: error("email"),
      phone: error("phone"),
      stars: error("stars"),
      nps: error("nps"),
      choices: error("choices"),
      choice: error("choice"),
      invalid: error("invalid"),
    },
    checkAnswer: t("checkAnswer"),
    starsOf: t.raw("starsOf") as string,
    sending: t("sending"),
    answerOne: t("answerOne"),
    preview: t("preview"),
    securityCheck: t("securityCheck"),
    tooMany: t("tooMany"),
    couldntSend: t("couldntSend"),
    offline: t("offline"),
    demo: t("demo"),
    honeypot: t("honeypot"),
    closed: t("closed"),
  };
}
