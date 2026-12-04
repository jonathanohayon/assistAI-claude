// Is an email sender configured for tenant-triggered emails? (server-only)
//
// The supplier's sandbox sender (lib/email.ts FROM_DEFAULT) must never send an
// email a TENANT triggered: the owner recap and the dashboard test email
// refuse instead when no sender is set. This is the ONE check they use.
// It returns a boolean only: never the value, never the variable's name, to a
// caller that might put it in a response.

type Env = Record<string, string | undefined>;

/** The configured sender, or null when it is unset or blank. Server-side use only. */
export function configuredEmailSender(env: Env = process.env): string | null {
  const v = env.EMAIL_FROM;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** true when a sender is configured (unset or blank → false). */
export function emailSenderConfigured(env: Env = process.env): boolean {
  return configuredEmailSender(env) !== null;
}

/**
 * SITE4: the sender of a vox / leads account e-mail (EMAIL_FROM_VOX /
 * EMAIL_FROM_LEADS), or null when unset or blank. Never EMAIL_FROM: a site
 * without its own sender is refused (lib/site-email.ts senderForSite).
 */
export function siteEmailSender(site: "vox" | "leads", env: Env = process.env): string | null {
  const v = site === "vox" ? env.EMAIL_FROM_VOX : env.EMAIL_FROM_LEADS;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Is the sender of an ACCOUNT e-mail of `site` configured? The same rule as
 * lib/site-email.ts senderForSite: reception → EMAIL_FROM; vox / leads →
 * their own sender (never reception's). Boolean only.
 */
export function accountEmailSenderConfigured(site: "reception" | "vox" | "leads", env: Env = process.env): boolean {
  return site === "reception" ? emailSenderConfigured(env) : siteEmailSender(site, env) !== null;
}
