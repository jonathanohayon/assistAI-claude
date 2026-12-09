// The browser run's AUTH_SECRET must never appear in its output: the suites'
// stdout / stderr, the runner's own output, or the run's logs (server, build,
// migrate, seed). The runner scans all of them with secretLeaks() and FAILS
// the run on a hit (scripts/run-browser-suites.mjs). Guarded by
// scripts/tests/browser-secret-scan.test.ts (presence control: a planted copy
// of the secret, in each form, is flagged).

/**
 * The textual forms of `secret` worth scanning for: the value itself (and,
 * for a hex secret, its upper-case spelling), its UTF-8 base64 / base64url,
 * and for a hex secret the base64 / base64url of its raw bytes. Base64 forms
 * drop their padding so a copy inside a longer encoding still matches.
 * @param {string} secret
 * @returns {string[]}
 */
export function secretForms(secret) {
  if (!secret) return [];
  const forms = new Set([secret]);
  const b64 = (buf) => buf.toString("base64").replace(/=+$/, "");
  const b64url = (buf) => buf.toString("base64url");
  const utf8 = Buffer.from(secret, "utf8");
  forms.add(b64(utf8));
  forms.add(b64url(utf8));
  if (/^[0-9a-f]+$/i.test(secret) && secret.length % 2 === 0) {
    forms.add(secret.toLowerCase());
    forms.add(secret.toUpperCase());
    const raw = Buffer.from(secret, "hex");
    forms.add(b64(raw));
    forms.add(b64url(raw));
  }
  // A form too short to be meaningful would flag noise; secrets here are 64 hex chars.
  return [...forms].filter((f) => f.length >= 16);
}

/**
 * Which forms of `secret` appear in `text` (their NAMES, never the values).
 * @param {string} text
 * @param {string} secret
 * @returns {string[]}
 */
export function secretLeaks(text, secret) {
  if (!secret || !text) return [];
  const names = [];
  const forms = secretForms(secret);
  const label = (f) =>
    f === secret ? "the value" : f === secret.toUpperCase() || f === secret.toLowerCase() ? "the value (other case)" : f.includes("-") || f.includes("_") ? "a base64url form" : "a base64 form";
  for (const f of forms) if (text.includes(f)) names.push(label(f));
  return [...new Set(names)];
}
