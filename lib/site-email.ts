// SITE4: the sender and the brand of an account e-mail, per site. SERVER-ONLY.
//
// Sender: reception keeps today's (EMAIL_FROM, read by lib/email.ts exactly as
// before). vox → EMAIL_FROM_VOX, leads → EMAIL_FROM_LEADS. A vox / leads
// e-mail whose sender is UNSET is REFUSED: not sent, one console line, one
// admin alert per site per day. It is NEVER sent from reception's sender
// (VP's rule: refuse rather than fall back).
//
// Brand: the PRODUCT name in subjects, bodies and footers, through the
// explicit {brand} placeholder of messages/*.json (Email.*). Reception's is
// today's "Tamara", so a reception e-mail is byte-identical. The persona's
// name (the agent "Tamara", every site) is literal text, never substituted.
// Only the brand strings change, not the templates (vox's own templates are
// tamaraHenry's V10).

import { emailSenderConfigured, siteEmailSender } from "@/lib/email-sender";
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

/**
 * The values every account e-mail message gets: `{brand}` is an explicit
 * placeholder in the PRODUCT-brand strings of messages/*.json (subjects,
 * headings, signatures, "your … trial / subscription / dashboard"). It is
 * never a text replace: the persona's name ("Tamara", the agent, the same on
 * every site) is written literally in the messages and never changes.
 */
export function brandValues(site: Site): { brand: string } {
  return { brand: siteBrand(site) };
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

/**
 * The site-aware EARLY CHECK of a tenant-triggered send route (answered 503
 * { error: "not_configured" } BEFORE any work: nothing parsed, counted,
 * stored or sent, never a 500 send_failed):
 *   - reception → today's check, unchanged (EMAIL_FROM set, no alert);
 *   - vox / leads → its own sender (EMAIL_FROM_VOX / EMAIL_FROM_LEADS);
 *     unset → false, with senderForSite's console line + daily site alert.
 */
export async function siteSenderReady(
  site: Site,
  kind: string,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  if (site === "reception") return emailSenderConfigured(env);
  return (await senderForSite(site, () => null, kind, env)) !== null;
}
