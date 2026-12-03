// Post-call owner recap by WHATSAPP, sent by /api/calls/end.
//
// The wrapper around the recap ("📞 New call received" heading, the caller
// line, "unknown number") is in the tenant's primary language, with the SAME
// strings as the owner recap email (messages/*.json → Email.ownerRecap:
// `heading`, `unknownNumber`). French is byte-identical to the old hard-coded
// text: "📞 Nouvel appel reçu\n\n<recap>\n\n— <number | numéro inconnu>".
//
// Two delivery paths, both carrying the SAME text:
//   - template: WHATSAPP_OWNER_TEMPLATE_SID_<LANG>, else the legacy
//     WHATSAPP_OWNER_TEMPLATE_SID. The approved template text and SID are
//     never built here: only the {{1}} variable's VALUE (the text below).
//   - free-form: no template SID set → the text is the message Body.
//
// The sender is injectable (`ownerRecapWhatsAppDeps`): tests never reach the
// WhatsApp provider.

import { ltrIsolate } from "./phone-utils";
import type { RecapLocale, RecapStrings } from "./owner-recap-email";
import { clipRecap, ownerMessageLine, ownerMessageLineWithin, type OwnerMessage } from "./owner-message";
import { sendWhatsApp, type WhatsAppOptions, type WhatsAppResult } from "./whatsapp";

const RECAP_LOCALES: readonly RecapLocale[] = ["fr", "he", "en"];

/** The tenant's primary language → a recap locale; anything else → fr. */
export function toRecapLocale(raw: string | null | undefined): RecapLocale {
  const short = (raw ?? "").toLowerCase().split("-")[0];
  return (RECAP_LOCALES as readonly string[]).includes(short) ? (short as RecapLocale) : "fr";
}

/**
 * The longest owner recap sent by WhatsApp, in characters. The tightest
 * limit on the paths it may take: the template variable value (cut at 1000
 * below, as before), Meta's template body parameter (1024), a Twilio message
 * body (1600), a Meta text body (4096).
 */
export const OWNER_WHATSAPP_MAX = 1000;

/** The room kept for the caller's quoted words when the model's recap is long. */
const MIN_QUOTE_ROOM = 300;

/**
 * The owner WhatsApp recap text: heading, recap, the caller's quoted message
 * (when one was dictated), "— <caller>". Without a message: byte-identical to
 * before. With one: at most OWNER_WHATSAPP_MAX characters, and a cut is never
 * silent — the quote ends with "…" and a line pointing to the call log.
 */
export function ownerRecapWhatsAppText(
  input: {
    forOwner: string;
    fromNumber: string | null | undefined;
    ownerMessage?: OwnerMessage | null;
    locale?: RecapLocale;
  },
  t: RecapStrings,
  max: number = OWNER_WHATSAPP_MAX,
): string {
  // ltrIsolate: the recap may be Hebrew (RTL); keep the "+" in front.
  const caller = input.fromNumber ? ltrIsolate(input.fromNumber) : t("unknownNumber");
  const head = `${t("heading")}\n\n`;
  const tail = `\n\n— ${caller}`;
  const msg = input.ownerMessage ?? null;
  if (!msg) return `${head}${input.forOwner}${tail}`;
  const locale = input.locale ?? "fr";
  const recap = input.forOwner.trim() ? `${input.forOwner}\n\n` : "";
  const full = `${head}${recap}${ownerMessageLine(msg, locale)}${tail}`;
  if (full.length <= max) return full;
  // Too long: the caller's words keep at least MIN_QUOTE_ROOM characters;
  // the model's recap is clipped (visibly) only when it leaves less.
  let owner = recap;
  const quoteRoom = () => max - head.length - owner.length - tail.length;
  if (quoteRoom() < MIN_QUOTE_ROOM && owner) {
    owner = `${clipRecap(input.forOwner.trim(), Math.max(1, max - head.length - tail.length - MIN_QUOTE_ROOM - 2))}\n\n`;
  }
  return `${head}${owner}${ownerMessageLineWithin(msg, locale, quoteRoom())}${tail}`;
}

/**
 * The owner template SID for the tenant's language, exactly as before:
 * WHATSAPP_OWNER_TEMPLATE_SID_<LANG> first, then the legacy SID, else none
 * (free-form).
 */
export function ownerRecapTemplateSid(
  primaryLanguage: string | null | undefined,
  env: Record<string, string | undefined>,
): string | undefined {
  const key = `WHATSAPP_OWNER_TEMPLATE_SID_${(primaryLanguage ?? "fr").toUpperCase()}`;
  return env[key] || env.WHATSAPP_OWNER_TEMPLATE_SID || undefined;
}

/** What is handed to the WhatsApp sender for the owner recap. */
export function ownerRecapWhatsAppMessage(
  input: {
    to: string;
    forOwner: string;
    fromNumber: string | null | undefined;
    primaryLanguage: string | null | undefined;
    /** The caller's dictated message (lib/owner-message.ts); absent = as before. */
    ownerMessage?: OwnerMessage | null;
  },
  t: RecapStrings,
  env: Record<string, string | undefined>,
): WhatsAppOptions {
  const body = ownerRecapWhatsAppText({ ...input, locale: toRecapLocale(input.primaryLanguage) }, t);
  const templateSid = ownerRecapTemplateSid(input.primaryLanguage, env);
  return {
    to: input.to,
    body,
    templateSid,
    templateVariables: templateSid ? { "1": body.slice(0, 1000) } : undefined,
    ownerTemplateFallback: true, // Meta provider only
  };
}

export const ownerRecapWhatsAppDeps = {
  send: sendWhatsApp as (opts: WhatsAppOptions) => Promise<WhatsAppResult>,
};

export async function sendOwnerRecapWhatsApp(
  input: Parameters<typeof ownerRecapWhatsAppMessage>[0],
  t: RecapStrings,
  env: Record<string, string | undefined> = process.env,
): Promise<WhatsAppResult> {
  return ownerRecapWhatsAppDeps.send(ownerRecapWhatsAppMessage(input, t, env));
}
