// The verified gate's client backstop as mounted (components/EmailUnverifiedGuard
// -> lib/email-unverified-guard): fetch is wrapped once however many guards
// mount; a same-origin /api/ 403 email_unverified sends the browser to the
// site's verification page; any other answer is left alone; the guard sits in
// the three signed-in trees and in no public layout.
// Run with:  npx tsx scripts/tests/email-unverified-guard.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { verifyEmailHref } from "../../lib/email-unverified-client";
import { mountEmailUnverifiedRedirect } from "../../lib/email-unverified-guard";
import { voxSessionEmail } from "../../app/vox-site/[locale]/session-source";

const ROOT = path.resolve(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fake window whose base fetch counts its calls and answers from a table. */
function fakeWindow(origin = "https://tenant.example.test") {
  const answers = new Map<string, () => Response>();
  const visits: string[] = [];
  let baseCalls = 0;
  const base = (async (input: RequestInfo | URL) => {
    baseCalls += 1;
    const key = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const answer = answers.get(key);
    if (!answer) throw new Error(`unexpected fetch ${key}`);
    return answer();
  }) as typeof fetch;
  const win = {
    fetch: base,
    location: { origin, assign: (u: string) => void visits.push(u) },
  };
  return { win, base, answers, visits, baseCalls: () => baseCalls };
}

async function main() {
  // 1. Mounted twice (nested layouts / StrictMode): fetch wrapped once.
  {
    const w = fakeWindow();
    const href = verifyEmailHref({ site: "reception", locale: "fr", email: "owner@example.test" });
    const releaseA = mountEmailUnverifiedRedirect(w.win, href);
    const wrappedOnce = w.win.fetch;
    assert.notEqual(wrappedOnce, w.base, "the first mount wraps fetch");
    const releaseB = mountEmailUnverifiedRedirect(w.win, href);
    assert.equal(w.win.fetch, wrappedOnce, "the second mount does not wrap again");

    w.answers.set("/api/agent/config", () => json(403, { error: "email_unverified" }));
    await w.win.fetch("/api/agent/config");
    assert.equal(w.baseCalls(), 1, "one call reaches the network once");
    assert.deepEqual(w.visits, [href], "one navigation, not one per mount");

    releaseB();
    assert.equal(w.win.fetch, wrappedOnce, "still wrapped while a guard is mounted");
    releaseB();
    assert.equal(w.win.fetch, wrappedOnce, "a release is counted once");
    releaseA();
    assert.equal(w.win.fetch, w.base, "the last release restores the original fetch");

    // StrictMode: mount -> release -> mount leaves exactly one wrapper.
    const r1 = mountEmailUnverifiedRedirect(w.win, href);
    r1();
    const r2 = mountEmailUnverifiedRedirect(w.win, href);
    assert.notEqual(w.win.fetch, w.base);
    w.visits.length = 0;
    await w.win.fetch("/api/agent/config");
    assert.deepEqual(w.visits, [href], "the remount still reacts, once");
    r2();
    assert.equal(w.win.fetch, w.base);
  }

  // 2. A 403 email_unverified -> the site's verification page.
  const cases: { site: "reception" | "vox"; locale: string; email: string | null; expected: string }[] = [
    { site: "reception", locale: "fr", email: "a+b@example.test", expected: "/fr/verify-email?email=a%2Bb%40example.test" },
    { site: "reception", locale: "he", email: "owner@example.test", expected: "/he/verify-email?email=owner%40example.test" },
    { site: "vox", locale: "fr", email: "dev@example.test", expected: "/fr/verification?email=dev%40example.test" },
    { site: "vox", locale: "en", email: null, expected: "/en/verification" },
  ];
  for (const c of cases) {
    const w = fakeWindow();
    const release = mountEmailUnverifiedRedirect(w.win, verifyEmailHref(c));
    w.answers.set("/api/vox/agents", () => json(403, { error: "email_unverified" }));
    const res = await w.win.fetch("/api/vox/agents", { method: "POST" });
    assert.equal(res.status, 403, "the caller still gets the response");
    assert.deepEqual(w.visits, [c.expected], `${c.site}/${c.locale}`);
    release();
  }

  // 3. Everything else passes through untouched.
  {
    const w = fakeWindow();
    const release = mountEmailUnverifiedRedirect(w.win, verifyEmailHref({ site: "reception", locale: "fr" }));
    w.answers.set("/api/a", () => json(403, { error: "forbidden" }));
    w.answers.set("/api/b", () => json(401, { error: "email_unverified" }));
    w.answers.set("https://other.example.test/api/c", () => json(403, { error: "email_unverified" }));
    w.answers.set("/api/d", () => new Response("<html>nope</html>", { status: 403 }));
    w.answers.set("/not-api/e", () => json(403, { error: "email_unverified" }));
    w.answers.set("/api/f", () => json(200, { error: "email_unverified" }));
    for (const url of ["/api/a", "/api/b", "https://other.example.test/api/c", "/api/d", "/not-api/e", "/api/f"]) {
      const res = await w.win.fetch(url);
      assert.notEqual(res.bodyUsed, true, `${url}: body left unread for the caller`);
    }
    assert.deepEqual(w.visits, [], "another 403, a 401, a cross-origin 403, a non-JSON 403, a non-API path, a 200: no navigation");
    release();
  }

  // 4. The vox layout's e-mail read: the session's, or null (fail-open).
  assert.equal(await voxSessionEmail(async () => ({ user: { id: "u1", email: "dev@example.test" } })), "dev@example.test");
  assert.equal(await voxSessionEmail(async () => ({ user: { id: "u1" } })), null);
  assert.equal(await voxSessionEmail(async () => null), null);
  assert.equal(await voxSessionEmail(async () => { throw new Error("boom"); }), null);

  // 5. Source: the component installs through the counted mount, in an
  //    effect whose cleanup is the release; it imports no server module.
  //    Reception's component and its vox twin (the vox tree imports nothing
  //    from today's components/) hold the same one-line effect.
  const guards = ["components/EmailUnverifiedGuard.tsx", "components/vox/EmailUnverifiedGuard.tsx"].map(src);
  for (const guard of guards) {
    assert.match(guard, /^"use client";/);
    assert.match(
      guard,
      /useEffect\(\s*\(\) => mountEmailUnverifiedRedirect\(window, verifyEmailHref\(\{ site, locale, email \}\)\),\s*\[site, locale, email\],?\s*\)/,
      "the effect returns the release (StrictMode remount stays single)",
    );
    assert.match(guard, /import \{ mountEmailUnverifiedRedirect \} from "@\/lib\/email-unverified-guard";/);
    assert.doesNotMatch(guard, /installEmailUnverifiedRedirect/, "never the raw install (it would double-wrap)");
    assert.doesNotMatch(guard, /process\.env/);
    assert.doesNotMatch(guard, /className/, "renders nothing");
  }
  const clientImports = [...guards, src("lib/email-unverified-guard.ts"), src("lib/email-unverified-client.ts")]
    .flatMap((s) => [...s.matchAll(/(?:\bfrom|^import|\bimport\()\s*"([^"]+)"/gm)].map((m) => m[1]));
  assert.ok(clientImports.includes("react"), "the import scan sees the imports");
  for (const spec of clientImports) {
    assert.ok(
      ["react", "@/lib/email-unverified-client", "@/lib/email-unverified-guard", "@/lib/api/unverified-code"].includes(spec),
      `client bundle import ${spec}`,
    );
  }

  // 6. Source: mounted in exactly the three signed-in trees, never in a public layout.
  const walk = (dir: string): string[] =>
    readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
      .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"));
  const mounters = [...walk("app"), ...walk("components")].filter((f) => /<EmailUnverifiedGuard\b/.test(src(f))).sort();
  assert.deepEqual(mounters, [
    "app/[locale]/dashboard/layout.tsx",
    "app/[locale]/onboarding/page.tsx",
    "app/vox-site/[locale]/compte/layout.tsx",
  ]);
  for (const f of mounters) assert.equal(src(f).match(/<EmailUnverifiedGuard\b/g)?.length, 1, `${f}: mounted once`);
  assert.match(src("app/[locale]/dashboard/layout.tsx"), /<EmailUnverifiedGuard site="reception" locale=\{locale\} email=\{me\?\.email \?\? session\.user\.email\} \/>/);
  assert.match(src("app/[locale]/onboarding/page.tsx"), /<EmailUnverifiedGuard site="reception" locale=\{locale\} email=\{meCheck\?\.email \?\? session\.user\.email\} \/>/);
  const voxLayout = src("app/vox-site/[locale]/compte/layout.tsx");
  assert.match(voxLayout, /<EmailUnverifiedGuard site="vox" locale=\{locale\} email=\{email\} \/>/);
  assert.match(voxLayout, /import \{ EmailUnverifiedGuard \} from "@\/components\/vox\/EmailUnverifiedGuard";/);
  assert.match(voxLayout, /const email = await voxSessionEmail\(\);/, "the e-mail is the server session's");
  for (const f of ["app/[locale]/dashboard/layout.tsx", "app/[locale]/onboarding/page.tsx"]) {
    assert.match(src(f), /import \{ EmailUnverifiedGuard \} from "@\/components\/EmailUnverifiedGuard";/, f);
  }
  // 7. The raw install is not idempotent: only the counted mount (and the
  //    helper's own file) may name it in app/, components/, lib/.
  const rawUsers = [...walk("app"), ...walk("components"), ...walk("lib")]
    .filter((f) => /\binstallEmailUnverifiedRedirect\b/.test(src(f)))
    .sort();
  assert.deepEqual(rawUsers, ["lib/email-unverified-client.ts", "lib/email-unverified-guard.ts"], "raw install users");

  for (const f of ["app/[locale]/layout.tsx", "app/vox-site/[locale]/layout.tsx", "app/_root/root-html.tsx"]) {
    assert.doesNotMatch(src(f), /EmailUnverifiedGuard/, `${f}: a public layout never mounts it`);
  }

  console.log("email-unverified-guard: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
