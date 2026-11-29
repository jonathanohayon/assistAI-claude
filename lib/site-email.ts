// SITE4: the sender and the brand of an account e-mail, per site. SERVER-ONLY.
//
// Sender: reception keeps today's (EMAIL_FROM, read by lib/email.ts exactly as
// before). vox → EMAIL_FROM_VOX, leads → EMAIL_FROM_LEADS. A vox / leads
// e-mail whose sender is UNSET is REFUSED: not sent, one console line, one
// admin alert per site per day. It is NEVER sent from reception's sender
// (VP's rule: refuse rather than fall back).
//
// Brand: the product name in subjects, bodies and footers. Reception's is
// today's "Tamara", so a reception e-mail is byte-identical (the brand
// functions are the identity for it). Only the brand strings change, not the
// templates (vox's own templates are tamaraHenry's V10).

import { siteEmailSender } from "@/lib/email-sender";
import type { Site } from "@/lib/sites";

/** Leads' name is PROVISIONAL: Jonathan names the product later; change it here only. */
const LEADS_BRAND_PROVISIONAL = "Leads Tamara";

export const SITE_BRANDS: Readonly<Record<Site, string>> = {
  reception: "Tamara",
  vox: "Vox Tamara",
  leads: LEADS_BRAND_PROVISIONAL,
};

/** The product name an account of `site` reads in its e-mails. */
export function siteBrand(site: Site): string {
  return SITE_BRANDS[site];
}

const RECEPTION_BRAND = SITE_BRANDS.reception;
// The brand word alone ("Tamara", never "aitamara" or "Tamaras").
const BRAND_WORD = /(?<![\p{L}\p{N}_])Tamara(?![\p{L}\p{N}_])/gu;

/** Replaces the brand word of a TEMPLATE string. Reception: the identity. */
export function brandText(s: string, site: Site): string {
  const brand = siteBrand(site);
  return brand === RECEPTION_BRAND ? s : s.replace(BRAND_WORD, brand);
}

// Private-use code points: never in a message, never in customer data.
const OPEN = "";
const CLOSE = "";
const TOKEN = /(\d+)/g;

/**
 * Wraps a translator so its output carries the site's brand, WITHOUT touching
 * the interpolated values: every string value is swapped for a token before
 * formatting and restored after the brand pass, so a customer's business name
 * or a caller's words that contain "Tamara" stay as they are. Numbers (plural
 * selectors) and functions (rich-text tags) pass through untouched.
 * Reception: the translator itself, unwrapped.
 */
export function brandTranslator<V extends Record<string, unknown> | undefined, K extends string>(
  t: (key: K, vars?: V) => string,
  site: Site,
): (key: K, vars?: V) => string {
  if (siteBrand(site) === RECEPTION_BRAND) return t;
  return (key, vars) => {
    if (!vars) return brandText(t(key), site);
    const saved: string[] = [];
    const masked: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vars)) {
      if (typeof v === "string") {
        masked[k] = `${OPEN}${saved.length}${CLOSE}`;
        saved.push(v);
      } else masked[k] = v;
    }
    const out = brandText(t(key, masked as V), site);
    return out.replace(TOKEN, (_, i: string) => saved[Number(i)] ?? "");
  };
}

/** The outside effects of a refusal, injectable so tests never alert for real. */
export const siteEmailDeps = {
  alert: async (args: { key: string; subject: string; body: string; dedupMs: number }): Promise<unknown> => {
    // Dynamic: lib/alerts.ts imports lib/email.ts, which imports this module.
    const { alertAdmins } = await import("@/lib/alerts");
    return alertAdmins(args);
  },
  log: (line: string): void => console.error(line),
};

const DAY_MS = 24 * 60 * 60 * 1000;
const SENDER_VAR: Readonly<Record<Exclude<Site, "reception">, string>> = {
  vox: "EMAIL_FROM_VOX",
  leads: "EMAIL_FROM_LEADS",
};

/**
 * The sender of an account e-mail of `site`, or null = REFUSED.
 *   - reception → `reception()`, today's expression, unchanged (its own null
 *     handling stays the caller's, as before);
 *   - vox / leads → its own sender; unset → null, one console line (no
 *     recipient, no content) and one admin alert per site per day.
 * `kind` names the e-mail in the log and the alert ("welcome", ...).
 */
export async function senderForSite(
  site: Site,
  reception: () => string | null,
  kind: string,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  if (site === "reception") return reception();
  const from = siteEmailSender(site, env);
  if (from) return from;
  siteEmailDeps.log(`[email] SITE4: ${kind} e-mail refused for site ${site}: its sender is not configured`);
  try {
    await siteEmailDeps.alert({
      key: `site4_email_sender_missing:${site}`,
      subject: `${siteBrand(site)} e-mails refused: no sender configured`,
      body:
        `An e-mail ("${kind}") to a ${site} account was refused because ${SENDER_VAR[site]} is not set. ` +
        `Every ${site} e-mail is refused until it is (never sent from reception's sender). ` +
        `Set ${SENDER_VAR[site]} to a sender on a domain verified in Resend.`,
      dedupMs: DAY_MS,
    });
  } catch {
    // Alerting never breaks the caller; the console line above is the trace.
  }
  return null;
}
