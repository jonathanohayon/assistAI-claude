// SERVER ONLY. The vox support address, from the VOX_SUPPORT_EMAIL env (VP
// 05/12): the day the mailbox exists, setting the env makes every vox support
// mailto appear, with no code change. The vox pages are rendered per request
// (the site is resolved from the request headers), so the value is read at
// request time and reaches only server-rendered HTML: each page reads it here
// and passes it down as a prop. No client module imports this file and the
// env never carries a NEXT_PUBLIC_ prefix (scripts/tests/vox-support-email.test.ts).
//
// Unset, empty or invalid → null, exactly the pages without an address: the
// sentence alone, no « écrivez-nous », no mailto. Invalid also logs ONE
// warning per distinct value, with the value masked.

/** One plain address: a local part, "@", a dotted domain with a letter TLD. No spaces, commas, angle brackets, "mailto:" or a display name. */
export const VOX_SUPPORT_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

const warned = new Set<string>();

/** A value for a log line: its first character, an ellipsis and its length; never the value itself. */
export function maskSupportValue(v: string): string {
  return `${v.slice(0, 1)}… (${v.length} chars)`;
}

/** The vox support address (VOX_SUPPORT_EMAIL, trimmed), or null when unset, empty or not one plain address. */
export function voxSupportEmail(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env.VOX_SUPPORT_EMAIL ?? "").trim();
  if (v === "") return null;
  if (VOX_SUPPORT_EMAIL_RE.test(v)) return v;
  if (!warned.has(v)) {
    warned.add(v);
    console.warn(`[vox] VOX_SUPPORT_EMAIL=${maskSupportValue(v)} is not one plain address: the vox pages show no support link`);
  }
  return null;
}
