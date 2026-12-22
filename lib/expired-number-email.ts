// The warning e-mail of lib/expired-numbers.ts: its words (messages/*.json
// Email.expiredNumber) and its HTML. PURE: the strings are passed in.
// One e-mail per account, listing every number it holds.
import { formatStopDate, type ReminderLocale } from "./renewal-reminder";

export type ExpiredNumberKey = "subject" | "subjectMany" | "body" | "bodyMany" | "endedPaid" | "endedFree";
export type ExpiredNumberStrings = (key: ExpiredNumberKey, vars: Record<string, string>) => string;

export type ExpiredNumberInput = {
  locale: ReminderLocale;
  /** E.164, at least one. */
  numbers: readonly string[];
  paidUntil: Date;
  releaseAt: Date;
  freeAccess: boolean;
  link: string;
};

const escapeHtml = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/** A phone number keeps its own order inside Hebrew text (isolated left-to-right). */
const shown = (n: string, locale: ReminderLocale): string => (locale === "he" ? `\u2066${n}\u2069` : n);

export function renderExpiredNumberEmail(i: ExpiredNumberInput, t: ExpiredNumberStrings): { subject: string; text: string; html: string } {
  const many = i.numbers.length > 1;
  const vars = {
    numbers: i.numbers.map((n) => shown(n, i.locale)).join(", "),
    date: formatStopDate(i.releaseAt, i.locale),
    end: formatStopDate(i.paidUntil, i.locale),
    link: i.link,
  };
  const all = { ...vars, ended: t(i.freeAccess ? "endedFree" : "endedPaid", vars) };
  const subject = t(many ? "subjectMany" : "subject", all);
  const text = t(many ? "bodyMany" : "body", all);
  const link = escapeHtml(i.link);
  const dir = i.locale === "he" ? "rtl" : "ltr";
  const paragraphs = text
    .split("\n\n")
    .map((p) => `  <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#374151;">${escapeHtml(p).replace(link, `<a href="${link}" style="color:#be185d;">${link}</a>`)}</p>`)
    .join("\n");
  const html = `<div dir="${dir}" lang="${i.locale}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a;text-align:${dir === "rtl" ? "right" : "left"};">
${paragraphs}
</div>`;
  return { subject, text, html };
}
