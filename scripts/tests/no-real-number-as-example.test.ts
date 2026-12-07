// A realistic number must never serve as an "E.164 example" in API or
// library code: examples use the mock +972500000000. The support
// WhatsApp number lives only in the SUPPORT_WHATSAPP env (never in the repo).
// Run with:  npx tsx scripts/tests/no-real-number-as-example.test.ts

import assert from "node:assert/strict";

import { assertScanRead, scanSources } from "./helpers/source-scan";

// A realistic Israeli mobile of the 058 range (the support line's range), in
// international or local form. Mock examples are +97250…, never 58.
const REALISTIC_058 = /(?:\+?972|\b0)58\d{7}\b/;
const SENTINEL = "app/api/dashboard/config/route.ts";

const scan = scanSources(["app/api", "lib"], { ext: /\.(ts|tsx|js|mjs|json)$/ });

// The scan must have read the real tree, or "no match" proves nothing.
assertScanRead(scan, "no-real-number", { minFiles: 200, minPerRoot: 20, sentinels: [SENTINEL] });

// The sentinel still carries the mock example, so the scan reads current content.
assert.match(scan.text.get(SENTINEL) ?? "", /\+972500000000/, `${SENTINEL}: uses the mock E.164 example`);

const offenders = scan.files.filter((f) => REALISTIC_058.test(scan.text.get(f)!));
assert.deepEqual(offenders, [], "no file under app/api or lib contains a realistic 058 number");
// The pattern really catches both forms (built from parts: no literal here).
assert.ok(REALISTIC_058.test("+972" + "58" + "1234567") && REALISTIC_058.test("0" + "58" + "1234567"));
assert.ok(!REALISTIC_058.test("+972500000001"));

console.log(`ok: ${scan.files.length} files scanned, no realistic 058 number in app/api and lib`);
