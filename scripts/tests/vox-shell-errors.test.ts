// The /compte 404 and error pages render INSIDE the vox app shell.
//   1. the boundaries: compte/not-found.tsx and compte/error.tsx sit next to compte/layout.tsx
//      (Next: a segment's not-found renders inside its layout; its error.js wraps the segment's
//      pages, not its own layout); error.tsx is a client component;
//   2. the 404 inside the real shell (VoxAppShell under a /compte router tree, fr + en): the rail
//      (ONE labelled <nav>), the account block, the skip target = THE <main>, ONE h1 (the copy),
//      the primary link to « Mes agents », noindex; the shell hands the page its status setter;
//   3. aria-current: on a 404 NO destination is current (/compte/agents/<id>, /compte/appels/<id>,
//      the wizard); the same places without the 404 keep exactly one (the sensor's control);
//   4. the error page inside the shell: the retry button, the link to « Mes agents », no error
//      detail; nothing logged;
//   5. a failing /compte LAYOUT (the vox root boundary, no shell around it): the root 404 / error
//      page draws the public header, main and footer itself (VoxStatusFrame) — before: a bare page;
//      on a public page and inside the shell it adds nothing (no second main);
//   6. the copy keys exist in fr and en (same shape, non-empty, no supplier word);
//   7. unknown /compte paths (compte/[...rest]): signed out → the pages' sign-in redirect (never a
//      404 that tells which paths exist), signed in → notFound() (the shell 404); every REAL /compte
//      route, enumerated from the route tree, still resolves to its own page under Next's route
//      order (sorted-routes + route-regex), never to a catch-all; unknown paths → compte/[...rest],
//      not the vox root one (control: without compte/[...rest], /compte/nope → the root catch-all);
//   8. mutants: the 404 outside the shell, a 404 that leaves a destination current, a second h1,
//      a lost link, a printed error detail → RED.
// Mock data only (example.test, +33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-shell-errors.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { AppRouterContext, LayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { getRouteRegex } from "next/dist/shared/lib/router/utils/route-regex";
import { getSortedRoutes } from "next/dist/shared/lib/router/utils/sorted-routes";
import { createElement, useContext, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderAccountCatchAll } from "../../app/vox-site/[locale]/compte/catch-all";
import VoxAccountErrorPage from "../../app/vox-site/[locale]/compte/error";
import VoxAccountNotFoundPage from "../../app/vox-site/[locale]/compte/not-found";
import { voxShellAgents, voxShellProps } from "../../app/vox-site/[locale]/compte/shell-source";
import VoxRootErrorPage from "../../app/vox-site/[locale]/error";
import VoxRootNotFoundPage from "../../app/vox-site/[locale]/not-found";
import { VoxAppShell, VoxAppShellView, voxShellPlaceOf } from "../../components/vox/AppShell";
import { VoxBodyChrome } from "../../components/vox/BodyChrome";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { SkipLink } from "../../components/vox/Shell";
import { VoxShellStatusContext } from "../../components/vox/shell-status";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale), timeZone: "Europe/Paris" }, h(ToastProvider, null, node))));
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const ok = (m: string) => console.log(`  ✓ ${m}`);

const ID = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const UNKNOWN = "5f1c2b7e-0000-4000-8000-00000000abcd";
const conn = (i: number, over: Partial<ConnectorView> = {}): ConnectorView =>
  ({ id: ID(i), name: "agent-commandes", numberE164: "+33100000000", numberLabel: null, mode: "lead", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true, ...over }) as ConnectorView;
const pageOf = (connectors: ConnectorView[]): ConnectorsPageView =>
  ({ connectors, limits: { max: 5, used: connectors.length, inTrial: false }, canAdd: { ok: true, price: null }, legacyConversion: { willConvert: false, numberE164: null } }) as ConnectorsPageView;
const props = (l: VoxLocale) => ({
  ...voxShellProps(l, voxShellAgents(l, pageOf([conn(1), conn(2, { name: "faq-mock", numberE164: "+33100000001", state: "unreachable" })])), { email: "camille@example.test", plan: "Essai · 9 jours" }),
  signOutAction: async () => {},
});
/** The /compte layout's router tree at a given child path (what useSelectedLayoutSegments reads). */
const compteTree = (segments: string[]) => {
  let node: [string, object] = ["__PAGE__", {}];
  for (const s of [...segments].reverse()) node = [s, { children: node }];
  return { parentTree: ["compte", { children: node }] };
};
/** The real shell (VoxAppShell) at a /compte path, the page as its child, behind the root skip link. */
const inShell = (l: VoxLocale, segments: string[], page: ReactNode) =>
  wrap(l, h("div", null, h(SkipLink, { locale: l }), h(LayoutRouterContext.Provider, { value: compteTree(segments) }, h(VoxAppShell, props(l), page))));

/** What a /compte status page must be: inside the shell, one nav, the skip target, one h1, the way back. */
function statusProblems(html: string, l: VoxLocale, h1: string, expectCurrent: number): string[] {
  const p: string[] = [];
  if (!/data-app-shell/.test(html)) p.push("not inside the app shell");
  if (!/class="vx-app__account" role="group"/.test(html)) p.push("no account block");
  if (count(html, /<nav\b/g) !== 1 || !/<nav class="vx-app__nav" aria-label="[^"]+"/.test(html)) p.push("not exactly one labelled <nav>");
  if (count(html, /<main\b/g) !== 1 || !/<a [^>]*href="#vx-main"/.test(html)) p.push("not exactly one main / no skip link");
  const main = /<main id="vx-main" class="vx-app__main">([\s\S]*)<\/main>/.exec(html)?.[1] ?? "";
  if (!main) p.push("the skip target is not the shell's main");
  if (count(html, /<h1\b/g) !== 1) p.push(`${count(html, /<h1\b/g)} h1, want 1`);
  if (!main.includes(`>${esc(h1)}</h1>`)) p.push("the page's h1 is not in the shell's main");
  const back = VOX_MESSAGES[l].Vox.status.account.agents;
  if (!new RegExp(`<a [^>]*href="/${l}/compte/agents"[^>]*>${esc(back)}</a>`).test(main)) p.push("no link back to « Mes agents » in the main");
  const currents = count(html, /aria-current="page"/g);
  if (currents !== expectCurrent) p.push(`${currents} aria-current="page", want ${expectCurrent}`);
  if (!/<meta name="robots" content="noindex, nofollow"\/>/.test(html)) p.push("not noindex");
  return p;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const dir = "app/vox-site/[locale]/compte";

  // ── 1. The boundaries ─────────────────────────────────────────────────────
  for (const f of ["layout.tsx", "not-found.tsx", "error.tsx"]) assert.ok(existsSync(path.join(ROOT, dir, f)), `${dir}/${f}`);
  assert.match(read(`${dir}/error.tsx`), /^"use client";/, "error.tsx is a client component");
  assert.match(code(`${dir}/error.tsx`), /retry=\{retry\}/, "error.tsx passes Next's retry");
  ok("compte/not-found.tsx + compte/error.tsx next to compte/layout.tsx; error.tsx is a client component");

  // ── 2 + 3. The 404 inside the shell, aria-current ─────────────────────────
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.status.account;
    const nf = inShell(l, ["agents", UNKNOWN], h(VoxAccountNotFoundPage));
    assert.deepEqual(statusProblems(nf, l, S.notFound.h1, 0), [], `${l}: 404 in the shell`);
    assert.ok(nf.includes(`<title>${esc(S.notFound.title)}</title>`), `${l}: 404 title`);
    assert.match(nf, /<a [^>]*class="vx-btn[^"]*"[^>]*href="\/(fr|en)\/compte\/agents"|<a [^>]*href="\/(fr|en)\/compte\/agents"[^>]*class="vx-btn/, `${l}: the link back is the primary button`);
  }
  // The shell hands the page under it its status setter (the 404's useVoxShellNotFound).
  {
    const seen: unknown[] = [];
    const Grab = ({ report }: { report: (v: unknown) => void }) => {
      report(useContext(VoxShellStatusContext));
      return h("h1", null, "x");
    };
    inShell("fr", ["agents", UNKNOWN], h(Grab, { report: (v: unknown) => seen.push(v) }));
    assert.equal(typeof seen[0], "function", "the shell provides the status setter");
    wrap("fr", h(Grab, { report: (v: unknown) => seen.push(v) }));
    assert.equal(seen[1], null, "control: no shell, no setter");
    assert.match(code("components/vox/AccountStatusPage.tsx"), /export function VoxAccountNotFound\(\) \{[\s\S]*?useVoxShellNotFound\(\);[\s\S]*?\n\}/, "the 404 page flags itself to the shell");
  }
  // On a 404 no destination is current; the same places without it keep exactly one (the control).
  for (const segs of [["agents", UNKNOWN], ["appels", UNKNOWN], ["agents", "nouveau"], ["agents"]]) {
    const view = (status: "not-found" | null) =>
      wrap("fr", h("div", null, h(SkipLink, { locale: "fr" }), h(VoxAppShellView, { ...props("fr"), ...voxShellPlaceOf(segs, status), icons: false }, h(VoxAccountNotFoundPage))));
    assert.equal(count(view("not-found"), /aria-current="page"/g), 0, `${segs.join("/")}: a 404 marks nothing current`);
    const control = count(view(null), /aria-current="page"/g);
    assert.equal(control, segs[1] === UNKNOWN && segs[0] === "agents" ? 0 : 1, `${segs.join("/")}: the URL's own place (control)`);
  }
  assert.equal(count(wrap("fr", h(VoxAppShellView, { ...props("fr"), ...voxShellPlaceOf(["appels", UNKNOWN], null), icons: false }, h("h1", null, "x"))), /aria-current="page"/g), 1, "presence control: « Appels » current without the 404");
  ok("404: inside the shell (rail, account block, one nav, skip target, one h1, link to « Mes agents »), fr + en, nothing current");

  // ── 4. The error page inside the shell ────────────────────────────────────
  const SECRET = "db-password-mock-7c1e at /srv/app/lib/secret.ts:42";
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.status.account;
    const err = inShell(l, ["appels"], h(VoxAccountErrorPage, { error: Object.assign(new Error(SECRET), { digest: "digest-mock-123" }), retry: () => {} }));
    assert.deepEqual(statusProblems(err, l, S.error.h1, 1), [], `${l}: error in the shell (the URL's place stays current)`);
    assert.match(err, new RegExp(`<button type="button" class="vx-btn[^"]*">${esc(S.error.retry)}</button>`), `${l}: a retry button`);
    assert.ok(!/db-password|secret\.ts|digest-mock/.test(err), `${l}: no error detail`);
  }
  assert.match(code("components/vox/AccountStatusPage.tsx"), /onClick=\{\(\) => retry\(\)\}/, "the button calls retry()");
  for (const f of [`${dir}/error.tsx`, "components/vox/AccountStatusPage.tsx"]) {
    assert.doesNotMatch(code(f), /console\.|error\.(message|digest|stack)|\{error\}|logEvent|captureException/, `${f}: prints and logs nothing of the error`);
  }
  ok("error: inside the shell, retry + link to « Mes agents », no detail, nothing logged");

  // ── 5. A failing /compte layout: the root boundary draws the public chrome ─
  const rootTree = (seg: string) => ({ parentTree: ["[locale]", { children: [seg, { children: ["__PAGE__", {}] }] }] });
  const header = h("header", { className: "vx-top" }, "header-mock");
  const footer = h("footer", { className: "vx-foot" }, "footer-mock");
  const body = (seg: string, page: ReactNode) => wrap("fr", h(LayoutRouterContext.Provider, { value: rootTree(seg) }, h(VoxBodyChrome, { header, footer }, page)));
  // Sensor control: on a /compte route the body chrome draws nothing (today's bare frame for a plain child).
  assert.doesNotMatch(body("compte", h("p", null, "plain")), /header-mock|<main/, "control: the /compte route gets no public chrome");
  assert.match(body("tarifs", h("p", null, "plain")), /header-mock[\s\S]*<main/, "control: a public route gets the public chrome");
  for (const [what, page] of [
    ["404", h(VoxRootNotFoundPage)],
    ["error", h(VoxRootErrorPage, { error: new Error(SECRET), unstable_retry: () => {} })],
  ] as const) {
    const failed = body("compte", page);
    assert.match(failed, /<header class="vx-top">header-mock<\/header><main id="vx-main">[\s\S]*<h1[\s\S]*<\/main><footer class="vx-foot">footer-mock<\/footer>/, `${what}: a failing /compte layout → header, main, footer`);
    assert.equal(count(failed, /<main\b/g), 1, `${what}: one main`);
    const pub = body("tarifs", page);
    assert.equal(count(pub, /<main\b/g), 1, `${what}: a public page: one main (the frame adds nothing)`);
    assert.equal(count(pub, /<header class="vx-top">/g), 1, `${what}: a public page: one header`);
  }
  // Inside the shell under the app chrome, the frame adds nothing either (the shell clears it).
  {
    const html = wrap("fr", h(LayoutRouterContext.Provider, { value: rootTree("compte") }, h(VoxBodyChrome, { header, footer }, h(LayoutRouterContext.Provider, { value: compteTree(["agents"]) }, h(VoxAppShell, props("fr"), h(VoxRootNotFoundPage))))));
    assert.equal(count(html, /<main\b/g), 1, "inside the shell: one main");
    assert.doesNotMatch(html, /header-mock|footer-mock/, "inside the shell: no public header / footer");
  }
  ok("a failing /compte layout: the root 404 / error draws header + main + footer (before: bare); nothing added elsewhere");

  // ── 6. The copy ───────────────────────────────────────────────────────────
  const shape = (o: unknown): unknown => (typeof o === "object" && o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : typeof o);
  assert.deepEqual(shape(VOX_MESSAGES.en.Vox.status.account), shape(VOX_MESSAGES.fr.Vox.status.account), "fr / en: the same keys");
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.status.account;
    for (const v of [S.notFound.title, S.notFound.h1, S.notFound.lede, S.error.title, S.error.h1, S.error.lede, S.error.retry, S.agents]) {
      assert.ok(typeof v === "string" && v.trim().length > 0, `${l}: non-empty`);
      assert.doesNotMatch(v, /openai|livekit|twilio|xai|grok|elevenlabs|deepgram|supabase|railway/i, `${l}: no supplier word`);
    }
  }
  assert.equal(VOX_MESSAGES.fr.Vox.status.account.error.retry, "Réessayer");
  ok("copy: Vox.status.account in fr and en, same keys, plain");

  // ── 7. Unknown /compte paths: the gate, then the shell 404; no real route shadowed ─
  {
    const digest = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return "";
      } catch (e) {
        return String((e as { digest?: string })?.digest ?? e);
      }
    };
    for (const l of VOX_LOCALES) {
      const out = await digest(() => renderAccountCatchAll(l, { userId: async () => null }));
      assert.match(out, new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;`), `${l}: signed out → the sign-in redirect (got ${out})`);
      const inn = await digest(() => renderAccountCatchAll(l, { userId: async () => "user-mock" }));
      assert.match(inn, /NEXT_HTTP_ERROR_FALLBACK;404/, `${l}: signed in → 404 (got ${inn})`);
    }
    assert.match(code(`${dir}/[...rest]/page.tsx`), /renderAccountCatchAll\(\(await params\)\.locale, await defaultVoxAccountDeps\(\)\)/, "the page runs the gate with the pages' own deps");

    // The vox route tree, as Next's router sees it (private _folders out, (groups) dropped).
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const f = path.join(d, n);
        if (!statSync(f).isDirectory()) return n === "page.tsx" ? [d] : [];
        return n.startsWith("_") ? [] : walk(f);
      });
    const routeOf = (d: string) =>
      "/" +
      path
        .relative(path.join(ROOT, "app"), d)
        .split(path.sep)
        .filter((s) => !/^\(.*\)$/.test(s))
        .join("/");
    const routes = walk(path.join(ROOT, "app/vox-site")).map(routeOf);
    const resolve = (list: string[], url: string) => getSortedRoutes(list).find((r) => getRouteRegex(r).re.test(url)) ?? null;
    const sample = (r: string) => r.replace("[locale]", "fr").replace("[...rest]", "nope").replace(/\[[a-z]+\]/g, UNKNOWN);
    const real = routes.filter((r) => r.startsWith("/vox-site/[locale]/compte") && !r.includes("[..."));
    for (const r of ["/vox-site/[locale]/compte", "/vox-site/[locale]/compte/agents", "/vox-site/[locale]/compte/agents/nouveau", "/vox-site/[locale]/compte/agents/[id]", "/vox-site/[locale]/compte/appels", "/vox-site/[locale]/compte/appels/[id]", "/vox-site/[locale]/compte/facturation", "/vox-site/[locale]/compte/parametres"]) {
      assert.ok(real.includes(r), `the enumeration finds ${r}`);
    }
    for (const r of real) assert.equal(resolve(routes, sample(r)), r, `${sample(r)} resolves to its own page`);
    const CA = "/vox-site/[locale]/compte/[...rest]";
    assert.ok(routes.includes(CA), "compte/[...rest] is a route");
    for (const u of ["/vox-site/fr/compte/nope", "/vox-site/en/compte/a/b", `/vox-site/fr/compte/agents/${UNKNOWN}/extra`, "/vox-site/fr/compte/appels/x/y"]) assert.equal(resolve(routes, u), CA, `${u} → compte/[...rest]`);
    assert.equal(resolve(routes, "/vox-site/fr/nope"), "/vox-site/[locale]/[...rest]", "a public unknown path keeps the root catch-all");
    assert.equal(resolve(routes.filter((r) => r !== CA), "/vox-site/fr/compte/nope"), "/vox-site/[locale]/[...rest]", "control: without compte/[...rest], /compte/nope falls to the root catch-all");
    ok(`unknown /compte paths: signed out → sign-in redirect, signed in → 404; ${real.length} real /compte routes resolve to their own page; unknown → compte/[...rest]`);
  }

  // ── 8. Mutants ────────────────────────────────────────────────────────────
  const l: VoxLocale = "fr";
  const S = VOX_MESSAGES[l].Vox.status.account;
  const good = inShell(l, ["agents", UNKNOWN], h(VoxAccountNotFoundPage));
  const mutants: [string, string, number][] = [
    ["the 404 outside the shell (today's bubbling)", wrap(l, h("div", null, h(SkipLink, { locale: l }), h(VoxAccountNotFoundPage))), 0],
    ["a destination left current on the 404", wrap(l, h("div", null, h(SkipLink, { locale: l }), h(VoxAppShellView, { ...props(l), ...voxShellPlaceOf(["appels", UNKNOWN], null), icons: false }, h(VoxAccountNotFoundPage)))), 0],
    ["a second h1", good.replace("</main>", "<h1>x</h1></main>"), 0],
    ["the link back lost", good.replace(/href="\/fr\/compte\/agents"(?=[^>]*>[^<]*<\/a><\/div>)/, 'href="/fr"'), 0],
    ["a second nav", good.replace("</main>", '<nav aria-label="x"></nav></main>'), 0],
  ];
  for (const [what, html, cur] of mutants) assert.notDeepEqual(statusProblems(html, l, S.notFound.h1, cur), [], `mutant « ${what} » must be RED`);
  assert.ok(/db-password/.test(`${SECRET}`), "sensor control: the detail detector sees the secret");
  ok(`mutants (${mutants.length}) → RED`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
