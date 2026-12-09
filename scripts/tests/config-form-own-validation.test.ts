// The settings form is noValidate (config-form-native-validation.test.ts):
// our own checks replace the browser's, with the SAME rules as the server,
// so nothing the server accepts is refused in the browser and nothing it
// refuses is half-saved around:
//   - the "Learn from my site" / scan address: parseRootUrl (browser) and
//     normalizeRootUrl (server crawl) agree, and a bare domain is accepted
//     (the old <input type="url"> refused "example.com");
//   - the company sheet's contact address: sheetEmailInvalid (browser) and
//     planSheetWrite (save route) agree;
//   - the owner recap address: ownerEmailClientIssue stops only a CHANGED
//     address the save route would refuse;
//   - the scan review's numbers: wholeNumber never yields what the number
//     check refused.
// No DB. Run with:  npx tsx scripts/tests/config-form-own-validation.test.ts
import assert from "node:assert/strict";

import { ownerEmailClientIssue } from "../../app/[locale]/dashboard/config/owner-email";
import { wholeNumber } from "../../app/[locale]/dashboard/website-scan-wizard";
import { sheetEmailInvalid } from "../../components/bricks/knowledge/knowledge-ui";
import { EMPTY_COMPANY_SHEET, type CompanySheet } from "../../lib/knowledge/contract";
import { planSheetWrite } from "../../lib/knowledge/store";
import { parseRecapEmail } from "../../lib/owner-recap-email";
import { normalizeRootUrl } from "../../lib/website-scan/crawl";
import { parseRootUrl } from "../../lib/website-scan/root-url";

// ── Scan address: browser rule = server rule ────────────────────────────────
const serverAccepts = (raw: string) => {
  try {
    return normalizeRootUrl(raw).href;
  } catch {
    return null;
  }
};
const URLS = [
  "example.com",
  "www.example.com/contact",
  "https://example.com",
  "http://example.com:8080/a?b=c",
  "  example.com  ",
  "HTTPS://EXAMPLE.COM",
  "",
  "   ",
  "ftp://example.com",
  "javascript://alert(1)",
  "https://",
  "http://exa mple.com",
  "exa mple.com",
  "votre site",
  "https://a<b.com",
  "https://[::1",
  "mailto:someone@example.com",
  "example",
];
for (const u of URLS) {
  assert.equal(parseRootUrl(u)?.href ?? null, serverAccepts(u), `parseRootUrl agrees with the server on ${JSON.stringify(u)}`);
}
// The sensor sees both outcomes (an absence is only meaningful next to a presence).
assert.ok(parseRootUrl("example.com"), "a bare domain is accepted (type=url refused it)");
// What is sent, shown back and stored after "Learn" is the server's normalised form.
assert.equal(parseRootUrl("exemple.com")?.href, "https://exemple.com/", "a bare domain becomes https://…/");
assert.equal(parseRootUrl("  exemple.com ")?.href, normalizeRootUrl("exemple.com").href, "the same as the scan's own normalisation");
assert.equal(parseRootUrl("http://exa mple.com"), null, "a space in the host is refused");
assert.equal(parseRootUrl("ftp://example.com"), null, "a non-http scheme is refused");
// Chrome's parser escapes a space in a host instead of refusing it (seen in the
// browser run: "votre site" reached the scan). Simulate that host here.
{
  const RealURL = globalThis.URL;
  // What Chrome returns for "https://votre site" (Node refuses to build it).
  class ChromeLikeURL {
    protocol = "https:";
    hostname: string;
    href: string;
    constructor(input: string) {
      this.hostname = String(input).replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/ /g, "%20");
      this.href = `https://${this.hostname}/`;
    }
  }
  globalThis.URL = ChromeLikeURL as unknown as typeof URL;
  try {
    assert.equal(new URL("https://votre site").hostname, "votre%20site", "the simulation escapes like Chrome");
    assert.ok(parseRootUrl("example.com"), "the simulation still accepts a plain host");
    assert.equal(parseRootUrl("votre site"), null, "an escaped space in the host is still refused");
  } finally {
    globalThis.URL = RealURL;
  }
}

// ── Sheet contact address: browser rule = save route rule ───────────────────
const withEmail = (email: string): CompanySheet => ({ ...EMPTY_COMPANY_SHEET, identity: { ...EMPTY_COMPANY_SHEET.identity, email } });
const routeRefusesEmail = (email: string) => {
  const w = planSheetWrite(EMPTY_COMPANY_SHEET, { identity: { email } });
  return !w.ok && w.fields.some((f) => f.startsWith("companySheet.identity.email"));
};
// One table for both addresses: [value, the save routes accept it?]. Both
// routes and both browser checks call lib/email-shape.ts isEmailShaped; the
// table pins the rule and each side's agreement with it.
const EMAIL_TABLE: [string, boolean][] = [
  ["", true], // optional: empty = no address
  ["   ", true], // blank = empty
  ["contact@example.com", true],
  [" Contact@Example.com ", true], // trimmed
  ["\tcontact@example.com\n", true],
  ["josé@exemple.fr", true], // Unicode local part
  ["用户@例子.广告", true], // Unicode domain
  ["x@y.z", true],
  ["contact@example", false], // missing TLD
  ["a@b", false],
  ["a@b.", false],
  ["a@.b", false],
  ["contact.example.com", false], // no @
  ["@example.com", false],
  ["contact@", false],
  ["a b@example.com", false], // inner space
  ["contact@exa mple.com", false],
  ["a@b@c.de", false], // two @
  ["contact@@exemple.com", false],
];
for (const [e, ok] of EMAIL_TABLE) {
  assert.equal(!routeRefusesEmail(e), ok, `sheet route on ${JSON.stringify(e)}`);
  assert.equal(!sheetEmailInvalid(withEmail(e)), ok, `sheet browser check on ${JSON.stringify(e)}`);
  assert.equal(parseRecapEmail(e).ok, ok, `recap route on ${JSON.stringify(e)}`);
  assert.equal(ownerEmailClientIssue({ ownerRecapEmail: "old@example.com", ownerRecapEmailEnabled: false }, { ownerRecapEmail: e, ownerRecapEmailEnabled: false }) === null, ok, `recap browser check on ${JSON.stringify(e)}`);
}
// Empty is optional on both routes: it saves, with no message.
assert.equal(planSheetWrite(withEmail("contact@example.com"), { identity: { email: "" } }).ok, true, "the sheet route stores an empty contact address");
assert.deepEqual(parseRecapEmail(""), { ok: true, value: "" }, "the recap route stores an empty address (a clear)");
assert.ok(sheetEmailInvalid(withEmail("contact@example")), "an address without a domain dot is refused");
assert.ok(!sheetEmailInvalid(withEmail("contact@example.com")), "a plain address is accepted");

// ── Owner recap address: only a changed, refused address stops the save ─────
const base = { ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true };
assert.equal(ownerEmailClientIssue(base, { ...base, ownerRecapEmail: "owner@example" }), "ownerEmailErrInvalid", "a changed invalid address stops the save");
assert.equal(ownerEmailClientIssue(base, { ...base, ownerRecapEmail: "new@example.com" }), null, "a changed valid address passes");
assert.equal(ownerEmailClientIssue(base, { ...base, ownerRecapEmail: "" }), null, "clearing the address is allowed");
assert.equal(ownerEmailClientIssue(base, { ...base, ownerRecapEmailEnabled: false }), null, "the switch alone is never checked");
assert.equal(ownerEmailClientIssue(base, base), null, "nothing changed, nothing checked");
for (const e of ["owner@example", "a@b.c", "x y@example.com", "OWNER@EXAMPLE.COM"]) {
  assert.equal(
    ownerEmailClientIssue({ ...base, ownerRecapEmail: "" }, { ...base, ownerRecapEmail: e }) === null,
    parseRecapEmail(e).ok,
    `the recap check agrees with the save route on ${JSON.stringify(e)}`,
  );
}

// ── Scan review numbers ─────────────────────────────────────────────────────
assert.equal(wholeNumber("45"), 45);
assert.equal(wholeNumber("1.5"), 2, "a decimal is rounded (step 1)");
assert.equal(wholeNumber("-5"), 0, "never negative");
assert.equal(wholeNumber("e"), 0, "a stray letter is 0");
assert.equal(wholeNumber(""), 0);

console.log("config-form-own-validation: ok");
