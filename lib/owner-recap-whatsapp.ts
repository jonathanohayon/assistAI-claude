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
import { renderUnconfirmedBlock, type UnconfirmedLine } from "./owner-recap/unconfirmed-lines";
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

/**
 * The least of the caller's words a cut WhatsApp recap keeps. With the message
 * first, a cut message keeps everything the heading, the number and the "call
 * log" line leave (≈ 850 characters at OWNER_WHATSAPP_MAX), far above this.
 */
export const MIN_QUOTE_ROOM = 300;

/** Below this many characters, the model's recap is left out, not shown as "…". */
const MIN_RECAP_ROOM = 2;

/**
 * The owner WhatsApp recap text. Without a message: heading, recap,
 * "— <caller>", byte-identical to before. With a dictated message, the
 * message comes FIRST (an owner reads the first lines of a notification):
 * heading, the caller's quoted message, "— <caller>", then the model's recap.
 * At most OWNER_WHATSAPP_MAX characters: the model's recap is trimmed first
 * (visible "…"); only when the message alone is too long is the message cut,
 * never silently — the quote ends with "…" and a line pointing to the call log.
 */
export function ownerRecapWhatsAppText(
  input: {
    forOwner: string;
    fromNumber: string | null | undefined;
    ownerMessage?: OwnerMessage | null;
    locale?: RecapLocale;
    /**
     * The unconfirmed-write lines (lib/owner-recap/unconfirmed-lines.ts): one
     * block right after the heading, part of the head, so no cut ever
     * removes it. Absent / empty = as before, byte for byte.
     */
    unconfirmedLines?: UnconfirmedLine[] | null;
  },
  t: RecapStrings,
  max: number = OWNER_WHATSAPP_MAX,
): string {
  // ltrIsolate: the recap may be Hebrew (RTL); keep the "+" in front.
  const caller = input.fromNumber ? ltrIsolate(input.fromNumber) : t("unknownNumber");
  const locale = input.locale ?? "fr";
  const block = renderUnconfirmedBlock(input.unconfirmedLines, locale);
  const head = block ? `${t("heading")}\n\n${block}\n\n` : `${t("heading")}\n\n`;
  const tail = `\n\n— ${caller}`;
  const msg = input.ownerMessage ?? null;
  if (!msg && !block) return `${head}${input.forOwner}${tail}`;
  if (!msg) {
    // The lines, then the model's recap (if any), then the caller; the recap
    // gives way first, with a visible "…", and the lines and caller stay.
    const minimal = `${t("heading")}\n\n${block}${tail}`;
    const recap = input.forOwner.trim();
    if (!recap) return minimal;
    const full = `${head}${recap}${tail}`;
    if (full.length <= max) return full;
    const room = max - head.length - tail.length;
    return room >= MIN_RECAP_ROOM ? `${head}${clipRecap(recap, room)}${tail}` : minimal;
  }
  const lead = `${head}${ownerMessageLine(msg, locale)}${tail}`;
  const recap = input.forOwner.trim();
  const full = recap ? `${lead}\n\n${recap}` : lead;
  if (full.length <= max) return full;
  // Too long: the model's recap gives way first, trimmed with a visible "…".
  const recapRoom = max - lead.length - 2;
  if (recap && recapRoom >= MIN_RECAP_ROOM) return `${lead}\n\n${clipRecap(recap, recapRoom)}`;
  if (lead.length <= max) return lead;
  // The message alone does not fit: it is cut visibly; the recap is in the call log.
  return `${head}${ownerMessageLineWithin(msg, locale, max - head.length - tail.length)}${tail}`;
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
    /** The unconfirmed-write lines, at the top; absent = as before. */
    unconfirmedLines?: UnconfirmedLine[] | null;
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
