// The neutral sign-up's 12 e-mails (the code e-mail, the owner notice, its
// Google-only variant × fr reception, fr vox, he reception, fr leads), rendered by the
// REAL lib/email.ts functions with MOCK env (scripts/tests/lib/
// signup-email-renders.ts: each site on its own mock host and sender):
//   1. each names ONLY its own site's brand (lib/site-email.ts SITE_BRANDS):
//      a vox e-mail never names reception's brand, and vice versa;
//   2. every link (each href / src, every bare URL in html and text) is on
//      its OWN site's host: a vox e-mail never links to reception, and vice versa;
//   3. each owner notice's "forgot password" link is its site's REQUEST page:
//      path === lib/auth/sign-in-path.ts forgotPasswordPath(site, locale), a
//      page that exists in the tree and reads no token; NEVER
//      RESET_PASSWORD_PATH (the token page); the Google-only notice has none;
//      Reception and leads share one brand: the sender and the hosts tell them apart;
//   4. it bites: rendering vox with reception's brand, swapping a link's
//      host, or pointing the reset link back at the token page (RESET_PASSWORD_PATH) fails.
// Nothing is sent. Run with:  npx tsx scripts/tests/signup-email-brand-isolation.test.ts
import "./lib/email-render-harness";

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

async function main() {
  const { renderSignupEmails, isolationProblems, resetLinkProblems, pageFileOf, urlsOf, MOCK_HOSTS, MOCK_SENDERS, CASES } = await import("./lib/signup-email-renders");
  const { SITE_BRANDS } = await import("../../lib/site-email");
  const brands = { ...SITE_BRANDS };

  const renders = await renderSignupEmails();
  assert.equal(renders.length, 12);
  assert.deepEqual(renders.map((r) => r.name), CASES.map((c) => `${c.kind}.${c.site}.${c.locale}`));
  for (const r of renders) {
    assert.deepEqual(isolationProblems(r, brands, MOCK_HOSTS, MOCK_SENDERS), [], r.name);
    if (r.kind !== "code") assert.ok(urlsOf(r.mail).length >= 1, `${r.name}: has links to check`);
  }
  // The links are really there and really on two different hosts.
  const voxUrls = renders.filter((r) => r.site === "vox").flatMap((r) => urlsOf(r.mail));
  const recUrls = renders.filter((r) => r.site === "reception").flatMap((r) => urlsOf(r.mail));
  assert.ok(voxUrls.length > 0 && voxUrls.every((u) => new URL(u).host === MOCK_HOSTS.vox));
  assert.ok(recUrls.length > 0 && recUrls.every((u) => new URL(u).host === MOCK_HOSTS.reception));
  const leadsUrls = renders.filter((r) => r.site === "leads").flatMap((r) => urlsOf(r.mail));
  assert.ok(leadsUrls.length > 0 && leadsUrls.every((u) => new URL(u).host === MOCK_HOSTS.leads));
  assert.equal(new Set(Object.values(MOCK_SENDERS)).size, 3, "three senders");
  console.log(`ok 1-2. 12 renders: own brand only, every link (${voxUrls.length + recUrls.length + leadsUrls.length}) on its own site's host`);

  // ── 3. The reset link: the REQUEST page, never the token page ──────────
  const { forgotPasswordPath, signInPath } = await import("../../lib/auth/sign-in-path");
  const { RESET_PASSWORD_PATH } = await import("../../lib/password-reset/policy");
  const resetPaths = [RESET_PASSWORD_PATH.reception, RESET_PASSWORD_PATH.vox("fr"), RESET_PASSWORD_PATH.vox("en")];
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : null);
  const expectFor = (r: { site: "reception" | "vox" | "leads"; locale: string }) => ({
    forgotPath: forgotPasswordPath(r.site, r.locale),
    signInPath: signInPath(r.site, r.locale),
    resetPaths,
    read,
  });
  for (const r of renders) assert.deepEqual(resetLinkProblems(r, expectFor(r)), [], r.name);
  assert.equal(forgotPasswordPath("reception", "fr"), "/fr/forgot-password");
  assert.equal(forgotPasswordPath("reception", "he"), "/he/forgot-password");
  assert.equal(forgotPasswordPath("leads", "en"), "/en/forgot-password", "leads: reception's request page");
  assert.equal(forgotPasswordPath("vox", "fr"), "/fr/mot-de-passe-oublie");
  assert.equal(forgotPasswordPath("vox", "he"), "/fr/mot-de-passe-oublie", "vox has no he: fr");
  for (const [site, l] of [["reception", "fr"], ["leads", "he"], ["vox", "en"]] as const) {
    assert.ok(existsSync(pageFileOf(site, forgotPasswordPath(site, l))), `${site}/${l}: the request page exists`);
    assert.ok(!resetPaths.includes(forgotPasswordPath(site, l)));
  }
  console.log("ok 3. every owner notice's reset link is its site's request page (exists, no token), never the token page (RESET_PASSWORD_PATH); Google: none");

  // ── 4. Mutants ───────────────────────────────────────────────────────────
  // (a) vox rendered with reception's brand → caught.
  const realVox = SITE_BRANDS.vox;
  (SITE_BRANDS as Record<string, string>).vox = SITE_BRANDS.reception;
  try {
    const mutant = await renderSignupEmails();
    const caught = mutant.filter((r) => r.site === "vox").map((r) => isolationProblems(r, brands, MOCK_HOSTS, MOCK_SENDERS));
    assert.ok(caught.length === 3 && caught.every((p) => p.length > 0), `mutant (vox with reception's brand) caught: ${JSON.stringify(caught)}`);
  } finally {
    (SITE_BRANDS as Record<string, string>).vox = realVox;
  }
  // (b) reception naming vox's brand → caught.
  const rec = renders.find((r) => r.name === "owner-notice.reception.fr")!;
  const recMut = { ...rec, mail: { ...rec.mail, text: `${rec.mail.text}\n${SITE_BRANDS.vox}` } };
  assert.ok(isolationProblems(recMut, brands, MOCK_HOSTS, MOCK_SENDERS).some((p) => p.includes("vox's brand")));
  // (c) a vox link on reception's host (in href only, then in text only) → caught.
  const vox = renders.find((r) => r.name === "owner-notice.vox.fr")!;
  const swap = (s: string) => s.split(MOCK_HOSTS.vox).join(MOCK_HOSTS.reception);
  for (const mail of [{ ...vox.mail, html: swap(vox.mail.html) }, { ...vox.mail, text: swap(vox.mail.text) }]) {
    assert.ok(isolationProblems({ ...vox, mail }, brands, MOCK_HOSTS, MOCK_SENDERS).some((p) => p.includes(`a link to ${MOCK_HOSTS.reception}`)));
  }
  // (d) a relative link → caught.
  const rel = { ...vox, mail: { ...vox.mail, html: vox.mail.html.replace(/href="https:\/\/[^/"]+/, 'href="') } };
  assert.ok(isolationProblems(rel, brands, MOCK_HOSTS, MOCK_SENDERS).some((p) => p.includes("not an absolute URL")));
  // (e) the reset link pointed back at the TOKEN page (reception fr and he, vox) → caught.
  for (const name of ["owner-notice.reception.fr", "owner-notice.reception.he", "owner-notice.vox.fr"]) {
    const r = renders.find((x) => x.name === name)!;
    const fp = forgotPasswordPath(r.site, r.locale);
    const back = r.site === "vox" ? RESET_PASSWORD_PATH.vox("fr") : RESET_PASSWORD_PATH.reception;
    const mail = { ...r.mail, html: r.mail.html.split(fp).join(back), text: r.mail.text.split(fp).join(back) };
    const p = resetLinkProblems({ ...r, mail }, expectFor(r));
    assert.ok(p.some((x) => x.includes("TOKEN page")), `${name}: mutant caught (${JSON.stringify(p)})`);
  }
  // (f) a forgot path with no page in the tree → caught.
  {
    const r = renders.find((x) => x.name === "owner-notice.reception.fr")!;
    const mail = { ...r.mail, html: r.mail.html.split("/fr/forgot-password").join("/fr/forgot-pass"), text: r.mail.text.split("/fr/forgot-password").join("/fr/forgot-pass") };
    assert.ok(resetLinkProblems({ ...r, mail }, { ...expectFor(r), forgotPath: "/fr/forgot-pass" }).some((x) => x.includes("no page")));
  }
  // (g) reception and leads swapped (one brand) → caught by the sender on
  // every e-mail, and by the host alone on every one that has a link.
  assert.equal(brands.leads, brands.reception, "the case this is for");
  for (const kind of ["code", "owner-notice", "owner-notice-google"] as const) {
    const of = (site: string) => renders.find((r) => r.name === `${kind}.${site}.fr`)!;
    for (const [is, as] of [["reception", "leads"], ["leads", "reception"]] as const) {
      const swapped = { ...of(as), mail: of(is).mail };
      const p = isolationProblems(swapped, brands, MOCK_HOSTS, MOCK_SENDERS);
      assert.ok(p.some((x) => x.includes("sent from")), `${kind}: ${is}'s e-mail as ${as}'s, by its sender`);
      const senderFixed = { ...swapped, mail: { ...swapped.mail, from: MOCK_SENDERS[as] } };
      const hostOnly = isolationProblems(senderFixed, brands, MOCK_HOSTS, MOCK_SENDERS);
      if (kind !== "code") assert.ok(hostOnly.some((x) => x.includes(`a link to ${MOCK_HOSTS[is]}`)), `${kind}: ${is}'s e-mail as ${as}'s, by its links`);
      else if (is === "leads") assert.ok(hostOnly.some((x) => x.includes("names leads's host")), "the code e-mail, by the address it names");
    }
  }
  console.log("ok 4. mutants caught: reception and leads swapped, vox with reception's brand, reception naming vox, a vox link on reception's host (href / text), a relative link, a reset link back on the token page (RESET_PASSWORD_PATH), a request page that does not exist");
  console.log("signup-email-brand-isolation: all assertions passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
