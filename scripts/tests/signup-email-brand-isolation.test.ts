// The neutral sign-up's 9 e-mails (the code e-mail, the owner notice, its
// Google-only variant × fr reception, fr vox, he reception), rendered by the
// REAL lib/email.ts functions with MOCK env (scripts/tests/lib/
// signup-email-renders.ts: reception and vox on DIFFERENT mock hosts):
//   1. each names ONLY its own site's brand (lib/site-email.ts SITE_BRANDS):
//      a vox e-mail never names reception's brand, and vice versa;
//   2. every link (each href / src, every bare URL in html and text) is on
//      its OWN site's host: a vox e-mail never links to reception, and vice versa;
//   3. it bites: rendering vox with reception's brand, or swapping a link's
//      host, makes the check fail.
// Nothing is sent. Run with:  npx tsx scripts/tests/signup-email-brand-isolation.test.ts
import "./lib/email-render-harness";

import assert from "node:assert/strict";

async function main() {
  const { renderSignupEmails, isolationProblems, urlsOf, MOCK_HOSTS, CASES } = await import("./lib/signup-email-renders");
  const { SITE_BRANDS } = await import("../../lib/site-email");
  const brands = { ...SITE_BRANDS };

  const renders = await renderSignupEmails();
  assert.equal(renders.length, 9);
  assert.deepEqual(renders.map((r) => r.name), CASES.map((c) => `${c.kind}.${c.site}.${c.locale}`));
  for (const r of renders) {
    assert.deepEqual(isolationProblems(r, brands, MOCK_HOSTS), [], r.name);
    if (r.kind !== "code") assert.ok(urlsOf(r.mail).length >= 1, `${r.name}: has links to check`);
  }
  // The links are really there and really on two different hosts.
  const voxUrls = renders.filter((r) => r.site === "vox").flatMap((r) => urlsOf(r.mail));
  const recUrls = renders.filter((r) => r.site === "reception").flatMap((r) => urlsOf(r.mail));
  assert.ok(voxUrls.length > 0 && voxUrls.every((u) => new URL(u).host === MOCK_HOSTS.vox));
  assert.ok(recUrls.length > 0 && recUrls.every((u) => new URL(u).host === MOCK_HOSTS.reception));
  console.log(`ok 1-2. 9 renders: own brand only, every link (${voxUrls.length + recUrls.length}) on its own site's host`);

  // ── 3. Mutants ───────────────────────────────────────────────────────────
  // (a) vox rendered with reception's brand → caught.
  const realVox = SITE_BRANDS.vox;
  (SITE_BRANDS as Record<string, string>).vox = SITE_BRANDS.reception;
  try {
    const mutant = await renderSignupEmails();
    const caught = mutant.filter((r) => r.site === "vox").map((r) => isolationProblems(r, brands, MOCK_HOSTS));
    assert.ok(caught.length === 3 && caught.every((p) => p.length > 0), `mutant (vox with reception's brand) caught: ${JSON.stringify(caught)}`);
  } finally {
    (SITE_BRANDS as Record<string, string>).vox = realVox;
  }
  // (b) reception naming vox's brand → caught.
  const rec = renders.find((r) => r.name === "owner-notice.reception.fr")!;
  const recMut = { ...rec, mail: { ...rec.mail, text: `${rec.mail.text}\n${SITE_BRANDS.vox}` } };
  assert.ok(isolationProblems(recMut, brands, MOCK_HOSTS).some((p) => p.includes("vox's brand")));
  // (c) a vox link on reception's host (in href only, then in text only) → caught.
  const vox = renders.find((r) => r.name === "owner-notice.vox.fr")!;
  const swap = (s: string) => s.split(MOCK_HOSTS.vox).join(MOCK_HOSTS.reception);
  for (const mail of [{ ...vox.mail, html: swap(vox.mail.html) }, { ...vox.mail, text: swap(vox.mail.text) }]) {
    assert.ok(isolationProblems({ ...vox, mail }, brands, MOCK_HOSTS).some((p) => p.includes(`a link to ${MOCK_HOSTS.reception}`)));
  }
  // (d) a relative link → caught.
  const rel = { ...vox, mail: { ...vox.mail, html: vox.mail.html.replace(/href="https:\/\/[^/"]+/, 'href="') } };
  assert.ok(isolationProblems(rel, brands, MOCK_HOSTS).some((p) => p.includes("not an absolute URL")));
  console.log("ok 3. mutants caught: vox with reception's brand, reception naming vox, a vox link on reception's host (href / text), a relative link");
  console.log("signup-email-brand-isolation: all assertions passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
