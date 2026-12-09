// The owner recap address rule, import-free so the settings form (client)
// checks an address with the SAME rule the save route applies
// (lib/owner-recap-email.ts re-exports it). The server stays the source of
// truth: the form only stops a save it already knows would be refused.

/** RFC 5321 caps a path at 254 characters. */
export const RECAP_EMAIL_MAX_LENGTH = 254;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RecapEmailParse = { ok: true; value: string } | { ok: false; error: string };

/**
 * The recap address as stored: trimmed + lowercased; '' (or null) = no
 * address, an intended clear. Anything else must look like an address.
 */
export function parseRecapEmail(raw: unknown): RecapEmailParse {
  if (raw == null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: "invalid_email" };
  const value = raw.trim().toLowerCase();
  if (!value) return { ok: true, value: "" };
  if (value.length > RECAP_EMAIL_MAX_LENGTH || !EMAIL_RE.test(value)) {
    return { ok: false, error: "invalid_email" };
  }
  return { ok: true, value };
}
