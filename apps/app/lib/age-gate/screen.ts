import "server-only";

import { randomBytes } from "node:crypto";
import { createRateLimiter, slidingWindow } from "@repo/rate-limit";
import cuid from "cuid";
import { after } from "next/server";
import { storageOrigins } from "@/lib/files/pdf-frame";
import {
  ENGLISH_SCAN_PAGES,
  type ScanPagesIntl,
  scanPagesIntlFor,
} from "@/lib/i18n/scan-pages";
import { baseUrl } from "@/lib/metadata";
import type { RedirectCode } from "@/lib/redirect/code";
import { escapeHtml, reportAbuseUrl } from "@/lib/redirect/pages";
import { scanDocument } from "@/lib/redirect/scan-page";
import { getClientIp } from "@/lib/request-guards";
import { isRecordableVisit } from "@/lib/scans";
import { darkerShade, type GateBranding } from "./branding";
import { gateBrandingForCode } from "./branding-server";
import { countAgeGate } from "./counts";
import { AGE_GATE_PASS_PARAM, createAgeGatePass } from "./pass";
import { type AgeGate, parseAgeGate } from "./shared";

// The age gate's screen (lib/age-gate/shared.ts) at a code's short link: one
// small server-rendered page in the scanner screens' look, before the
// redirect. The destination is never in it: passing posts the form back to
// the short link, and the server answers with a 303 to where the scan goes.
// No cookie and nothing stored in the browser, so every scan asks again.
//
// What the page sends: the form posts only `answer` (yes, no or leave) and,
// when the owner asks for it, `consent`. In birth-date mode the date field
// has no name: the inline script works out the age, clears the field and
// posts the outcome. The page's only other requests are QRdx's fonts and the
// owner's logo (sent without a referrer).

/** The query parameter of the "This content isn't available" screen. */
// A presigned storage download (lib/storage/r2.ts), where an uploaded file's
// link redirects when the bucket has no public address.
const PRESIGNED_STORAGE = "https://*.r2.cloudflarestorage.com";

/**
 * The CSP img-src sources for the screen's logo: its own origin and, for a
 * file uploaded to the workspace (\`<app>/api/files/<id>\`, which answers with
 * a redirect to storage), the storage origins too: CSP checks the redirect's
 * host as well.
 */
export function logoImageSources(logo: string): string {
  const url = new URL(logo);
  const sources = new Set([url.origin]);
  if (url.origin === baseUrl.origin && url.pathname.startsWith("/api/files/")) {
    for (const origin of storageOrigins()) sources.add(origin);
    sources.add(PRESIGNED_STORAGE);
  }
  return [...sources].join(" ");
}

export const AGE_GATE_UNAVAILABLE_PARAM = "unavailable";

const MAX_FORM_BYTES = 2048;

// Per visitor per code, plus per visitor overall, as for the password form
// (lib/redirect/lifecycle.ts). Nothing to guess here, so sized for a crowd
// behind one IP (a venue's Wi-Fi): it stops scripted counting, not people.
const answerCodeLimiter = createRateLimiter({
  limiter: slidingWindow(60, "60 s"),
});
const answerIpLimiter = createRateLimiter({
  limiter: slidingWindow(240, "60 s"),
});

async function isAnswerRateLimited(
  code: RedirectCode,
  request: Request,
): Promise<boolean> {
  const ip = getClientIp(request);
  try {
    const [perCode, perIp] = await Promise.all([
      answerCodeLimiter.limit(`age-gate:${code.id}:${ip}`),
      answerIpLimiter.limit(`age-gate:ip:${ip}`),
    ]);
    return !(perCode.success && perIp.success);
  } catch {
    return false;
  }
}

/** JSON safe to embed in an inline <script>. */
const scriptJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

// ES5, no dependencies: birth-date mode. Runs only where the browser has a
// date field; otherwise (and without JavaScript) the Yes and No buttons stay.
// `d` = { minimum, invalid }. The date never leaves the page: the field has
// no name and is cleared before the form posts the outcome.
export const BIRTH_DATE_SCRIPT = `(function(){var d=window.__qrdxGate,f=document.getElementById("qs-gate"),yn=document.getElementById("qs-yn"),box=document.getElementById("qs-dob"),input=document.getElementById("qs-dob-input"),answer=document.getElementById("qs-answer"),err=document.getElementById("qs-dob-error"),consent=document.getElementById("qs-consent"),leave=document.getElementById("qs-leave"),leaving=false;if(!(d&&f&&yn&&box&&input&&answer&&err))return;var probe=document.createElement("input");probe.setAttribute("type","date");if(probe.type!=="date")return;yn.hidden=true;box.hidden=false;answer.disabled=false;if(leave)leave.addEventListener("click",function(){leaving=true;answer.disabled=true});function bad(){err.textContent=d.invalid;err.hidden=false;input.setAttribute("aria-invalid","true");input.focus()}f.addEventListener("submit",function(e){if(leaving){input.value="";return}e.preventDefault();var m=/^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(input.value),n=new Date();if(!m){bad();return}var y=+m[1],mo=+m[2],da=+m[3],age=n.getFullYear()-y;if(n.getMonth()+1<mo||(n.getMonth()+1===mo&&n.getDate()<da))age--;if(age<0||age>130){bad();return}var ok=age>=d.minimum;if(ok&&consent&&!consent.checked){if(consent.reportValidity)consent.reportValidity();return}answer.value=ok?"yes":"no";input.value="";f.submit()});})();`;

const SCREEN_CSS = `.qs-logo{display:block;width:auto;height:auto;max-width:180px;max-height:64px;margin:0 0 28px;object-fit:contain}
.qs-box>p.qs-msg{white-space:pre-line;text-wrap:wrap;overflow-wrap:anywhere}
.qs-box>p.qs-q{margin:24px 0 0;color:var(--ink);font-size:17px;font-weight:600;line-height:24px}
.qs-form .qs-check{display:flex;align-items:flex-start;gap:12px;margin-top:4px;font-size:15px;font-weight:400;line-height:22px;cursor:pointer;overflow-wrap:anywhere}
.qs-form .qs-check input{flex:none;width:20px;height:20px;margin:1px 0 0;padding:0;accent-color:var(--blue);cursor:pointer}
.qs-hint{margin:0;color:var(--mute);font-size:13px;line-height:20px}
.qs-form .qs-acts{margin-top:16px}
.qs-form .qs-acts .qs-b{margin-top:0}
[hidden]{display:none!important}`;

interface Screen {
  /** The workspace's default look on its custom domains (./branding.ts) */
  branding?: GateBranding | null;
  status?: number;
  error?: "agreeMissing" | "tooManyAttempts";
}

/** The workspace's button color over the scan pages' blue. */
function accentStyle(branding: GateBranding | null): string {
  const accent = branding?.accentColor;
  if (!accent) return "";
  // body.qs outranks the sheet's own .qs, wherever the sheet sits.
  return `<style>body.qs{--blue:${accent};--blue-h:${darkerShade(accent)}}</style>`;
}

const logoImage = (logo: string | null) =>
  logo
    ? `<img class="qs-logo" src="${escapeHtml(logo)}" alt="" referrerpolicy="no-referrer">`
    : "";

/** The gate's screen for one scan, in the scanner's language. */
export function ageGatePage(
  code: Pick<RedirectCode, "slug">,
  gate: AgeGate,
  intl: ScanPagesIntl = ENGLISH_SCAN_PAGES,
  { status = 200, error, branding = null }: Screen = {},
): Response {
  const { t, locale } = intl;
  const { age, notice } = gate;
  const ageValues = age ? { age: age.minimum } : null;
  const birthDate = age?.answer === "birth-date";

  // Title and words: the owner's notice when there is one; otherwise the
  // age question itself is the title.
  const title =
    notice?.title ??
    (notice || !ageValues
      ? t("ageGate.noticeTitle")
      : t("ageGate.ageTitle", ageValues));
  const intro = notice
    ? `<p class="qs-msg">${escapeHtml(notice.message)}</p>`
    : ageValues
      ? `<p>${escapeHtml(t("ageGate.ageIntro", ageValues))}</p>`
      : "";
  const question =
    notice && ageValues
      ? `<p class="qs-q">${escapeHtml(t("ageGate.question", ageValues))}</p>`
      : "";

  const errorHtml = error
    ? `<p class="qs-error" id="qs-gate-error" role="alert">${escapeHtml(t(`ageGate.${error}`))}</p>`
    : "";
  const checkbox = notice?.checkbox
    ? `<label class="qs-check"><input id="qs-consent" name="consent" type="checkbox" value="1" required${error === "agreeMissing" ? ' aria-invalid="true" aria-describedby="qs-gate-error"' : ""}><span>${escapeHtml(notice.checkbox.label ?? t("ageGate.agree"))}</span></label>`
    : "";
  const continueLabel = escapeHtml(
    notice?.continueLabel ?? t("ageGate.continue"),
  );
  const leave = notice?.leave;
  const leaveButton = (id = "") =>
    leave
      ? `<button class="qs-b sec"${id ? ` id="${id}"` : ""} name="answer" type="submit" value="leave" formnovalidate>${escapeHtml(leave.label ?? t("ageGate.leave"))}</button>`
      : "";

  // Yes and No when the age is asked that way, and as the fallback of
  // birth-date mode (no JavaScript, or no date field); else one Continue.
  const yesNo = ageValues
    ? `<div class="qs-acts" id="qs-yn"><button class="qs-b" name="answer" type="submit" value="yes">${escapeHtml(t("ageGate.yes", ageValues))}</button><button class="qs-b sec" name="answer" type="submit" value="no" formnovalidate>${escapeHtml(t("ageGate.no"))}</button>${leaveButton()}</div>`
    : `<div class="qs-acts"><button class="qs-b" name="answer" type="submit" value="yes">${continueLabel}</button>${leaveButton()}</div>`;
  const birthDateBox = birthDate
    ? `<div id="qs-dob" hidden>
<label for="qs-dob-input">${escapeHtml(t("ageGate.birthDate"))}</label>
<input id="qs-dob-input" type="date" min="1900-01-01" autocomplete="off" aria-describedby="qs-dob-hint">
<p class="qs-error" id="qs-dob-error" role="alert" hidden></p>
<p class="qs-hint" id="qs-dob-hint">${escapeHtml(t("ageGate.birthDateHint"))}</p>
<input id="qs-answer" name="answer" type="hidden" value="" disabled>
<div class="qs-acts"><button class="qs-b" type="submit">${continueLabel}</button>${leaveButton("qs-leave")}</div>
</div>`
    : "";

  const nonce = birthDate ? randomBytes(16).toString("base64") : null;
  const script =
    nonce && age
      ? `<script nonce="${nonce}">window.__qrdxGate=${scriptJson({ minimum: age.minimum, invalid: t("ageGate.birthDateInvalid") })};${BIRTH_DATE_SCRIPT}</script>`
      : "";
  // The code's own logo wins over the workspace's default.
  const logoUrl = gate.logo ?? branding?.logo ?? null;
  const logo = logoImage(logoUrl);

  const html = scanDocument({
    locale,
    title: escapeHtml(title),
    fontsOrigin: baseUrl.origin,
    head: `<style>${SCREEN_CSS}</style>${accentStyle(branding)}`,
    body: `<main class="qs-row qs-main"><div class="qs-in"><div class="qs-box">
${logo}<h1>${escapeHtml(title)}</h1>
${intro}
${question}
<form class="qs-form" id="qs-gate" method="post">
${checkbox}
${errorHtml}
${yesNo}
${birthDateBox}
</form>
</div></div></main>
<footer class="qs-row qs-foot"><div class="qs-in"><a href="${escapeHtml(reportAbuseUrl(code.slug))}" rel="nofollow">${escapeHtml(t("reportAbuse"))}</a></div></footer>
${script}`,
  });

  const logoOrigin = logoUrl ? ` ${logoImageSources(logoUrl)}` : "";
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // The language follows Accept-Language (never cached anyway).
      "Content-Language": locale,
      Vary: "Accept-Language",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      // No form-action: browsers apply it to the redirect after the post too.
      "Content-Security-Policy": `default-src 'none'; img-src${logoOrigin || " 'none'"}; font-src ${baseUrl.origin}; style-src 'unsafe-inline'; script-src ${nonce ? `'nonce-${nonce}'` : "'none'"}; frame-ancestors 'none'; base-uri 'none'`,
      ...(status === 429 && { "Retry-After": "60" }),
    },
  });
}

/** "This content isn't available": where an under-age visitor lands without the owner's link. */
export function ageGateUnavailablePage(
  code: Pick<RedirectCode, "slug" | "ageGate">,
  intl: ScanPagesIntl = ENGLISH_SCAN_PAGES,
  branding: GateBranding | null = null,
): Response {
  const { t, locale } = intl;
  // Branded screens only: the code's own logo wins here as on the gate.
  const logo = branding
    ? (parseAgeGate(code.ageGate)?.logo ?? branding.logo)
    : null;
  const logoSources = logo ? `img-src ${logoImageSources(logo)}; ` : "";
  const html = scanDocument({
    locale,
    title: escapeHtml(t("ageGate.unavailableTitle")),
    fontsOrigin: baseUrl.origin,
    head: `${logo ? `<style>${SCREEN_CSS}</style>` : ""}${accentStyle(branding)}`,
    body: `<main class="qs-row qs-main"><div class="qs-in"><div class="qs-box">
${logoImage(logo)}<h1>${escapeHtml(t("ageGate.unavailableTitle"))}</h1>
<p>${escapeHtml(t("ageGate.unavailableMessage"))}</p>
</div></div></main>
<footer class="qs-row qs-foot"><div class="qs-in"><a href="${escapeHtml(reportAbuseUrl(code.slug))}" rel="nofollow">${escapeHtml(t("reportAbuse"))}</a></div></footer>`,
  });
  return new Response(html, {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Language": locale,
      Vary: "Accept-Language",
      "X-Robots-Tag": "noindex",
      "Content-Security-Policy": `default-src 'none'; ${logoSources}font-src ${baseUrl.origin}; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`,
    },
  });
}

/** The posted `answer` and `consent`, reading at most MAX_FORM_BYTES. */
async function readAnswer(
  request: Request,
): Promise<{ answer: string | null; consent: boolean }> {
  const none = { answer: null, consent: false };
  if (
    !request.body ||
    Number(request.headers.get("content-length") ?? 0) > MAX_FORM_BYTES
  ) {
    return none;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_FORM_BYTES) {
        await reader.cancel();
        return none;
      }
      chunks.push(value);
    }
  } catch {
    return none;
  }
  const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  // The last non-empty answer: a button's value comes after the hidden field.
  const answers = form.getAll("answer").filter(Boolean);
  return {
    answer: answers.at(-1) ?? null,
    consent: form.get("consent") === "1",
  };
}

/** Where a visitor who passed goes: the hosted page (with its pass) or the routed destination. */
async function passedLocation(
  code: RedirectCode,
  request: Request,
): Promise<string> {
  if (code.kind === "page") {
    // Relative, so the visitor stays on the host they scanned (custom domains too).
    const pass = encodeURIComponent(createAgeGatePass(code));
    return `/p/${encodeURIComponent(code.slug)}?${AGE_GATE_PASS_PARAM}=${pass}`;
  }
  try {
    // The scan was recorded by the GET that showed the screen; going straight
    // to the destination keeps it from being counted twice.
    const { resolveDestination } = await import("@/lib/redirect/routing");
    return await resolveDestination(code, request, {
      scanId: cuid(),
      now: new Date(),
    });
  } catch (error) {
    console.error("Short link routing failed after the age gate:", error);
    return code.destinationUrl;
  }
}

function seeOther(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

/**
 * The gate for one request: its screen (GET, HEAD), or a posted answer
 * checked and answered with a 303 (pass: the destination; under age: the
 * owner's link or the "not available" screen; leave: the owner's link).
 * Passes and declines are counted for people, never for bots.
 */
export async function ageGateResponse(
  code: RedirectCode,
  request: Request,
): Promise<Response> {
  const intl = await scanPagesIntlFor(request);
  const gate = parseAgeGate(code.ageGate);
  if (!gate) {
    // lifecycleState only gates codes with a valid gate; never reached.
    throw new Error("The age gate needs a gate");
  }
  // One branding read, for whichever screen is rendered (none on a 303).
  const screen = async (options: Screen = {}) =>
    ageGatePage(code, gate, intl, {
      ...options,
      branding: await gateBrandingForCode(code),
    });
  if (request.method !== "POST") return screen();
  if (await isAnswerRateLimited(code, request)) {
    return screen({
      status: 429,
      error: "tooManyAttempts",
    });
  }

  const { answer, consent } = await readAnswer(request);
  const counts = isRecordableVisit(request.headers);
  const count = (outcome: "passed" | "declined") => {
    if (!counts) return;
    const codeId = code.id;
    after(() => countAgeGate(codeId, outcome));
  };

  if (answer === "yes") {
    if (gate.notice?.checkbox && !consent) {
      return screen({
        status: 400,
        error: "agreeMissing",
      });
    }
    count("passed");
    return seeOther(await passedLocation(code, request));
  }
  if (answer === "no" && gate.age) {
    count("declined");
    return seeOther(gate.age.underAgeUrl ?? `?${AGE_GATE_UNAVAILABLE_PARAM}`);
  }
  if (answer === "leave" && gate.notice?.leave) {
    count("declined");
    return seeOther(gate.notice.leave.url);
  }
  return screen({ status: 400 });
}

/** Whether this GET asks for the "not available" screen (after "No"). */
export function asksUnavailable(request: Request): boolean {
  return new URL(request.url).searchParams.has(AGE_GATE_UNAVAILABLE_PARAM);
}
