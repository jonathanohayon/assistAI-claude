// Inputs for the owner recap WITHOUT a dictated message, and the recorder of
// their outputs (owner-recap-no-message.json). Mock data only (+1555 numbers).
// scripts/tests/owner-message.test.ts compares this tree's builders to the
// recorded outputs byte for byte: with no message, the recap must stay exactly
// what it was before "the message comes first".
//
// Recorded from main 32707f17a86050116965bef08f015beaf2743ccd (the builders
// before that change: lib/owner-recap-whatsapp.ts, lib/owner-recap-email.ts).
// To re-record, on a checkout whose no-message output is the reference:
//   npx tsx scripts/tests/fixtures/owner-recap-no-message-cases.ts > scripts/tests/fixtures/owner-recap-no-message.json
// A re-record changes the reference: say why in the PR.
import { readFileSync } from "node:fs";

import type { RecapLocale, RecapStrings, RenderedEmail } from "../../../lib/owner-recap-email";
import type { WhatsAppOptions } from "../../../lib/whatsapp";

export const RECORDED_FROM = "32707f17a86050116965bef08f015beaf2743ccd";

export const stringsFor = (locale: RecapLocale): RecapStrings => {
  const raw = readFileSync(new URL(`../../../messages/${locale}.json`, import.meta.url), "utf8");
  const ns = (JSON.parse(raw) as { Email: { ownerRecap: Record<string, string> } }).Email.ownerRecap;
  return (key, vars) => ns[key]!.replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? `{${k}}`);
};

export const LOCALES = ["fr", "en", "he"] as const;
export const NUMBERS = ["+15550001111", "", null] as const;
export const RECAPS = [
  "Prénom : Dana\nMotif : message pour le responsable\nTéléphone : +15550001111",
  "",
  "  spaced recap  \n",
  "x".repeat(1100), // over the 1000-char template value
  "הודעה בעברית\nשורה שנייה",
  "<b>&'\"</b>",
];
export const TEMPLATE_ENVS = [{}, { WHATSAPP_OWNER_TEMPLATE_SID: "HX_MOCK" }] as const;

export interface WhatsAppCase {
  key: string;
  locale: RecapLocale;
  forOwner: string;
  fromNumber: string | null;
  env: Record<string, string>;
}
export interface EmailCase {
  key: string;
  locale: RecapLocale;
  forOwner: string;
  fromNumber: string;
  businessName: string;
}

export function whatsappCases(): WhatsAppCase[] {
  const out: WhatsAppCase[] = [];
  for (const locale of LOCALES)
    for (const fromNumber of NUMBERS)
      RECAPS.forEach((forOwner, r) =>
        TEMPLATE_ENVS.forEach((env, e) =>
          out.push({ key: `wa ${locale} ${JSON.stringify(fromNumber)} recap${r} env${e}`, locale, forOwner, fromNumber, env }),
        ),
      );
  return out;
}

export function emailCases(): EmailCase[] {
  const out: EmailCase[] = [];
  for (const locale of LOCALES) {
    for (const fromNumber of ["+15550001111", ""])
      RECAPS.forEach((forOwner, r) =>
        out.push({ key: `email ${locale} ${JSON.stringify(fromNumber)} recap${r} signed`, locale, forOwner, fromNumber, businessName: "Demo Business" }),
      );
    out.push({ key: `email ${locale} unsigned`, locale, forOwner: RECAPS[0]!, fromNumber: "+15550001111", businessName: "" });
  }
  return out;
}

export interface Builders {
  ownerRecapWhatsAppText: (i: { forOwner: string; fromNumber: string | null }, t: RecapStrings) => string;
  ownerRecapWhatsAppMessage: (
    i: { to: string; forOwner: string; fromNumber: string | null; primaryLanguage: string },
    t: RecapStrings,
    env: Record<string, string | undefined>,
  ) => WhatsAppOptions;
  renderOwnerRecapEmail: (
    i: { locale: RecapLocale; forOwner: string; fromNumber: string; businessName: string },
    t: RecapStrings,
  ) => RenderedEmail;
}

export type Recorded = Record<string, { text?: string; message?: WhatsAppOptions; email?: RenderedEmail }>;

/** The outputs of `b` on every case (what the fixture holds). */
export function record(b: Builders): Recorded {
  const out: Recorded = {};
  for (const c of whatsappCases()) {
    const t = stringsFor(c.locale);
    out[c.key] = {
      text: b.ownerRecapWhatsAppText({ forOwner: c.forOwner, fromNumber: c.fromNumber }, t),
      message: b.ownerRecapWhatsAppMessage({ to: "+15550002222", forOwner: c.forOwner, fromNumber: c.fromNumber, primaryLanguage: c.locale }, t, c.env),
    };
  }
  for (const c of emailCases()) {
    out[c.key] = {
      email: b.renderOwnerRecapEmail({ locale: c.locale, forOwner: c.forOwner, fromNumber: c.fromNumber, businessName: c.businessName }, stringsFor(c.locale)),
    };
  }
  return out;
}

/** The fixture file's content: an "_about" note, then the outputs. */
export function fixtureJson(b: Builders, from: string): string {
  return `${JSON.stringify({ _about: `owner recap without a message, recorded from ${from}; see owner-recap-no-message-cases.ts`, cases: record(b) }, null, 1)}\n`;
}

if (process.argv[1]?.endsWith("owner-recap-no-message-cases.ts")) {
  void (async () => {
    const wa = await import("../../../lib/owner-recap-whatsapp");
    const email = await import("../../../lib/owner-recap-email");
    process.stdout.write(fixtureJson({ ...wa, ...email }, process.env.RECORDED_FROM || "this checkout"));
  })();
}
