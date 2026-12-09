// The ONE email address rule of the settings saves, import-free so the
// browser and the save routes share it (no copy to drift):
//   - the company sheet's contact address (lib/knowledge/store.ts, and the
//     settings form via components/bricks/knowledge/knowledge-ui.ts);
//   - the owner recap address (lib/recap-email-address.ts, server + form);
//   - the business identity address (lib/business.ts sanitizeBusinessConfig);
//   - the test-email recipient (lib/email-test/policy.ts, with its own 254 cap).
// It does NOT trim: each caller trims first. The literal regex lives only here
// (scripts/tests/email-shape-one-rule.test.ts guards it).
// Something@something.something, no whitespace, a single "@". Deliberately
// loose: the address is the customer's own; this only catches a typo.

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The (already trimmed) value looks like an email address. */
export function isEmailShaped(value: string): boolean {
  return EMAIL_SHAPE.test(value);
}
