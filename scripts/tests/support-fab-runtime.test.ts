// The prerendered landings' support link, resolved at REQUEST time
// (lib/public-support-contact.ts + GET /api/public/support-contact +
// components/marketing/use-runtime-support-url.ts). Mock numbers only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { PUBLIC_SUPPORT_CONTACT_CACHE_CONTROL, publicSupportContact } from "../../lib/public-support-contact";
import { isSupportUrl } from "../../components/marketing/use-runtime-support-url";

const ROOT = path.resolve(__dirname, "../..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const A = "15550000000";
const B = "15550000001";

// 1. Read per call: a changed SUPPORT_WHATSAPP shows with no rebuild (two env values → two links).
{
  const one = publicSupportContact("reception", "fr", { SUPPORT_WHATSAPP: A });
  const two = publicSupportContact("reception", "fr", { SUPPORT_WHATSAPP: B });
  assert.equal(one.status, 200);
  assert.ok("whatsappUrl" in one.body && one.body.whatsappUrl?.includes(A), "the first value");
  assert.ok("whatsappUrl" in two.body && two.body.whatsappUrl?.includes(B), "the changed value, same code");
  assert.equal(one.cacheControl, PUBLIC_SUPPORT_CONTACT_CACHE_CONTROL);
  assert.match(PUBLIC_SUPPORT_CONTACT_CACHE_CONTROL, /s-maxage=60/, "a changed number reaches visitors within a minute");
}
// 2. Unset / invalid → null (the button and the section stay hidden), still 200.
for (const env of [{}, { SUPPORT_WHATSAPP: "" }, { SUPPORT_WHATSAPP: "abc" }]) {
  const a = publicSupportContact("leads", "en", env);
  assert.deepEqual([a.status, a.body], [200, { whatsappUrl: null }], JSON.stringify(env));
}
// 3. Only the landings' sites and locales; anything else → 400, no echo, not cached.
for (const [s, l] of [["vox", "fr"], ["admin", "fr"], ["reception", "de"], [null, "fr"], ["reception", null], ["<x>", "fr"]] as const) {
  const a = publicSupportContact(s, l, { SUPPORT_WHATSAPP: A });
  assert.deepEqual([a.status, a.body, a.cacheControl], [400, { error: "bad_request" }, "no-store"], `${s}/${l}`);
}
// 4. The hook accepts only an https answer.
assert.ok(isSupportUrl(`https://example.test/x`));
for (const bad of [null, 1, "", "javascript:alert(1)", "http://example.test", "not a url"]) assert.ok(!isSupportUrl(bad), String(bad));
// 5. The wiring: the route is per request; the three prerendered landings pass their site.
assert.match(read("app/api/public/support-contact/route.ts"), /export const dynamic = "force-dynamic";/);
for (const [f, site] of [["app/[locale]/page.tsx", "reception"], ["app/[locale]/connect/page.tsx", "reception"], ["app/[locale]/sales/page.tsx", "leads"]] as const) {
  assert.ok(read(f).includes(`supportRuntime={{ site: "${site}", locale }}`), `${f}: resolves the link per request`);
}
for (const f of ["components/marketing/SupportFab.tsx", "components/marketing/landing/TalkToUs.tsx"]) {
  assert.match(read(f), /useRuntimeSupportUrl\(initialHref, runtime\)/, `${f}: uses the runtime link`);
}
// 6. The hook names no number and builds no link (the builder stays lib/support-contact.ts).
const hook = read("components/marketing/use-runtime-support-url.ts");
assert.doesNotMatch(hook, /\d{9,}|wa\.me|support-whatsapp|support-contact"/, "the hook holds no number, no builder, no reader");
console.log("ok: support link resolved per request on the prerendered landings");
