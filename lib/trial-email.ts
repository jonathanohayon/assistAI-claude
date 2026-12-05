// ONE TRIAL PER VERIFIED E-MAIL: the address's normal form (pure, no I/O).
//
// Two spellings of one inbox must give one form, so a "+tag" or a Gmail dot
// never buys a second trial:
//   1. trim + lower-case;
//   2. a "+tag" in the local part is dropped, on EVERY domain
//      ("ana+trial@example.com" → "ana@example.com");
//   3. gmail.com / googlemail.com only: the dots of the local part are
//      removed and googlemail.com maps to gmail.com
//      ("a.n.a@googlemail.com" → "ana@gmail.com").
// Nothing else is rewritten (other providers' dots are significant). A value
// with no "@" (or an empty side) is returned trimmed + lower-cased: never
// thrown on, it simply matches only itself.
//
// The normal form is NEVER stored: it is only the input of the keyed hash
// (lib/trial-history.ts trialEmailHash).

const GMAIL_DOMAINS: ReadonlySet<string> = new Set(["gmail.com", "googlemail.com"]);

export function normaliseTrialEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return email;
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus >= 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  // "+tag" alone ("+x@example.com") leaves no local part: keep the address as typed.
  if (!local) return email;
  return `${local}@${domain}`;
}
