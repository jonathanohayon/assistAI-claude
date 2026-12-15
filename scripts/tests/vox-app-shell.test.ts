// #725: the signed-in area's left-rail app shell, STRUCTURE ONLY, behind the
// code switch VOX_APP_SHELL (components/vox/app-shell-switch.ts, off).
//   1. the switch is OFF, and off means unchanged: the root layout renders the
//      public header, ONE <main id="vx-main"> and the footer; voxBodyFrame(false)
//      is that tree byte for byte; the /compte frame is the scope + guard +
//      the page; « Mes agents » renders today's tabs and no rail;
//   2. on: ONE labelled <nav>, the skip link's target is the shell's ONE main,
//      aria-current="page" on exactly ONE destination (the current one, never
//      « Documentation »), the account's agents listed with their state words
//      (from the « Mes agents » reader, fail-open), the account block slot,
//      the tabs gone, the drawer a showModal() <dialog> that calls
//      useModalDialog; the segment → destination / chrome maps;
//   3. mutants: two aria-current, an unlabelled nav, a second nav → RED.
// Mock data only (agent.example names, +33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-app-shell.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxAccountFrame } from "../../app/vox-site/[locale]/compte/account-frame";
import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { loadVoxShellAgents, VoxShellAccount, voxShellAgents, voxShellProps } from "../../app/vox-site/[locale]/compte/shell-source";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import { AccountNav } from "../../components/vox/AccountNav";
import { VOX_APP_SHELL } from "../../components/vox/app-shell-switch";
import { VoxAppShell, VoxAppShellView, voxShellSectionOf, type VoxAppShellProps } from "../../components/vox/AppShell";
import { PublicChrome, VoxBodyChrome, voxChromeOf } from "../../components/vox/BodyChrome";
import { voxBodyFrame } from "../../components/vox/body-frame";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { SkipLink } from "../../components/vox/Shell";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const code = (p: string) =>
  readFileSync(path.join(ROOT, p), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length;
const ok = (m: string) => console.log(`  ✓ ${m}`);

let n = 0;
function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    name: "agent-commandes",
    numberE164: "+33100000000",
    numberLabel: null,
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  } as ConnectorView;
}
const pageOf = (connectors: ConnectorView[]): ConnectorsPageView =>
  ({ connectors, limits: { max: 5, used: connectors.length, inTrial: false }, canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } }, legacyConversion: { willConvert: false, numberE164: null } }) as ConnectorsPageView;
const AGENTS = () => [
  conn({ name: "agent-commandes", state: "online" }),
  conn({ name: "faq-mock", numberE164: "+33100000001", state: "unreachable" }),
  conn({ name: "sans-numero", numberE164: null, state: "online" }),
  conn({ name: "", derived: true, numberE164: "+33100000002", state: "off", enabled: false }),
];
const deps = (page: ConnectorsPageView | null, userId: string | null = "user-mock"): VoxAccountDeps => ({
  userId: async () => userId,
  isAdmin: async () => false,
  loadPage: async () => page,
  env: { CLIENT_AGENT: "all" },
});
const signOut = async () => {};

/** The shell's own invariants over its markup (the mutants below turn each red). */
function shellProblems(html: string, current: string | null): string[] {
  const p: string[] = [];
  const navs = [...html.matchAll(/<nav\b[^>]*>/g)].map((m) => m[0]);
  if (navs.length !== 1) p.push(`${navs.length} <nav> landmarks, want 1`);
  if (navs.some((t) => !/aria-label="[^"]+"/.test(t))) p.push("a <nav> without aria-label");
  const currents = count(html, /aria-current="page"/g);
  if (current && currents !== 1) p.push(`${currents} aria-current="page", want exactly 1`);
  if (!current && currents !== 0) p.push(`${currents} aria-current="page" with no current destination`);
  if (count(html, /<main\b/g) !== 1) p.push("not exactly one <main>");
  if (!/<main id="vx-main"/.test(html)) p.push("the skip link's target #vx-main is not the main");
  return p;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. Off = unchanged ─────────────────────────────────────────────────────
  assert.equal(VOX_APP_SHELL, false, "the switch ships OFF until the sketch is approved");
  for (const l of VOX_LOCALES) {
    const html = renderToStaticMarkup((await VoxRootLayout({ children: h("p", { "data-page": "" }, "x"), params: Promise.resolve({ locale: l }) })) as ReactElement);
    assert.equal(count(html, /<header class="vx-top"/g), 1, `${l}: the public header`);
    assert.equal(count(html, /<footer class="vx-foot"/g), 1, `${l}: the footer`);
    assert.match(html, /<main id="vx-main"><p data-page="">x<\/p><\/main>/, `${l}: ONE main around the page`);
    assert.doesNotMatch(html, /data-app-shell/, `${l}: no app shell`);
    assert.ok(html.indexOf('href="#vx-main"') < html.indexOf("<header"), `${l}: the skip link first`);
  }
  // voxBodyFrame(false) is today's tree byte for byte (the pre-#725 JSX, literally).
  const parts = { header: h("header", { className: "vx-top" }, "H"), footer: h("footer", null, "F"), children: h("p", null, "C") };
  const today = renderToStaticMarkup(h("div", null, parts.header, h("main", { id: "vx-main" }, parts.children), parts.footer));
  assert.equal(renderToStaticMarkup(h("div", null, voxBodyFrame(false, parts))), today, "body frame off = header, main, footer");
  assert.equal(renderToStaticMarkup(h("div", null, h(PublicChrome, parts))), today, "the public chrome on = the same tree");
  // The /compte frame off: the scope, the guard, the page as is (no shell element anywhere).
  const frameOff = voxAccountFrame({ locale: "fr", email: "client@example.test", shell: null, children: h("p", { "data-page": "" }, "page") }) as ReactElement<{ children: ReactNode[] }>;
  const kids = frameOff.props.children as ReactNode[];
  assert.equal(kids.length, 2);
  assert.ok(isValidElement(kids[1]) && kids[1].type === "p", "off: the page is the scope's direct child (no shell)");
  // « Mes agents » off: today's tabs, aria-current on « Mes agents », no rail.
  for (const l of VOX_LOCALES) {
    const html = wrap(l, await renderAgentsPage(l, deps(pageOf(AGENTS()))));
    assert.match(html, /<nav class="vx-wrap vx-accnav" aria-label="[^"]+">/, `${l}: the tabs`);
    assert.equal(count(html, /data-section="/g), 4, `${l}: four tabs`);
    assert.match(html, /aria-current="page" data-section="agents"/, `${l}: « Mes agents » current`);
    assert.doesNotMatch(html, /vx-app|data-app-shell/, `${l}: no rail`);
  }
  ok("off: root layout = header + one main + footer; frames = today's trees; the /compte tabs render, no rail");

  // ── 2. On ──────────────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const t = voxMessages(l).Vox;
    const agents = voxShellAgents(l, pageOf(AGENTS()));
    assert.deepEqual(
      agents.map((a) => [a.name, a.state]),
      [
        ["agent-commandes", t.kit.pill.online],
        ["faq-mock", t.kit.pill.unreachable],
        ["sans-numero", t.kit.pill.setup_incomplete],
        [t.account.agents.defaultName, t.kit.pill.off],
      ],
      `${l}: agents + state words (a numberless agent is « À terminer », the derived card its default name)`,
    );
    const props: Omit<VoxAppShellProps, "children"> = voxShellProps(l, agents, h(VoxShellAccount, { locale: l, email: "client@example.test", signOutAction: signOut }));
    for (const current of ["agents", "calls", "billing", "settings"] as const) {
      const html = wrap(l, h("div", null, h(SkipLink, { locale: l }), h(VoxAppShellView, { ...props, current }, h("h1", null, "Page title"))));
      assert.deepEqual(shellProblems(html, current), [], `${l} ${current}: the shell's invariants`);
      assert.match(html, new RegExp(`data-section="${current}"><a aria-current="page" href="/${l}/compte/[a-z]+"`), `${l}: aria-current on ${current}`);
      assert.match(html, /<nav class="vx-app__nav" aria-label="[^"]+">/, `${l}: the rail's nav is labelled`);
      assert.match(html, /<main id="vx-main" class="vx-app__main"><h1>Page title<\/h1><\/main>/, `${l}: the page's h1 is the main's title`);
      assert.match(html, /href="#vx-main"/, `${l}: the skip link targets the main`);
    }
    const html = wrap(l, h(VoxAppShellView, { ...props, current: "agents" }, h("h1", null, "x")));
    for (const a of agents) assert.ok(html.includes(`${a.name.replace(/'/g, "&#x27;")}</a> <span class="vx-app__state" data-agent-state="true">${a.state.replace(/'/g, "&#x27;")}</span>`), `${l}: ${a.name} + its state as text`);
    assert.match(html, /data-section="agents">.*?<ul class="vx-app__agents" aria-label="[^"]+">/, `${l}: the agents sit under « Mes agents »`);
    assert.match(html, /<li data-docs="true"><a href="\/[a-z]+\/aide">/, `${l}: « Documentation » listed, never current`);
    assert.match(html, /data-account-email="true">client@example.test<\/p><form/, `${l}: the account block (e-mail + sign-out)`);
    assert.match(html, /<button type="button" class="vx-app__menu" aria-haspopup="dialog" aria-expanded="false" aria-controls="[^"]+">/, `${l}: the menu button`);
    assert.match(html, /<dialog id="[^"]+" class="vx-app__drawer" aria-label="[^"]+">/, `${l}: the drawer is a labelled native <dialog>`);
    // No current destination (an unknown segment): no aria-current at all.
    assert.deepEqual(shellProblems(wrap(l, h(VoxAppShellView, { ...props, current: null }, "x")), null), []);
    // The tabs are gone inside the shell.
    assert.equal(renderToStaticMarkup(h(AccountNav, { locale: l, current: "agents", shell: true })), "", `${l}: no tabs in the shell`);
    assert.notEqual(renderToStaticMarkup(h(AccountNav, { locale: l, current: "agents", shell: false })), "", `${l}: presence control: the tabs off`);
  }
  // The data read: the « Mes agents » reader, fail-open.
  assert.equal((await loadVoxShellAgents("fr", deps(pageOf(AGENTS())))).length, 4);
  assert.deepEqual(await loadVoxShellAgents("fr", deps(pageOf(AGENTS()), null)), [], "no session → none");
  assert.deepEqual(await loadVoxShellAgents("fr", deps(null)), [], "no page → none");
  assert.deepEqual(await loadVoxShellAgents("fr", { ...deps(null), loadPage: async () => Promise.reject(new Error("db down")) }), [], "a read error → none");
  assert.match(code("app/vox-site/[locale]/compte/layout.tsx"), /VOX_APP_SHELL\s*\?[\s\S]*loadVoxShellAgents[\s\S]*:\s*null/, "the rail's read happens only with the switch on");
  assert.match(code("app/vox-site/[locale]/compte/shell-source.tsx"), /deps\.loadPage\(userId\)/, "the same reader as « Mes agents »");
  // The frames on: the /compte frame wraps the page in VoxAppShell; the root frame hands over to VoxBodyChrome.
  const props = voxShellProps("fr", [], null);
  const frameOn = voxAccountFrame({ locale: "fr", email: null, shell: props, children: "page" }) as ReactElement<{ children: ReactNode[] }>;
  const shellEl = (frameOn.props.children as ReactNode[])[1];
  assert.ok(isValidElement(shellEl) && shellEl.type === VoxAppShell && (shellEl.props as { children: ReactNode }).children === "page", "on: the page inside VoxAppShell");
  const bodyOn = voxBodyFrame(true, parts);
  assert.ok(isValidElement(bodyOn) && bodyOn.type === VoxBodyChrome, "on: the root body chrome decides per segment");
  assert.equal(voxChromeOf("compte"), "app");
  for (const s of [null, "tarifs", "aide", "connexion", "comptes"]) assert.equal(voxChromeOf(s), "public", `${s}: public chrome`);
  assert.deepEqual(
    ["agents", "appels", "facturation", "parametres", null, "nouveau"].map(voxShellSectionOf),
    ["agents", "calls", "billing", "settings", null, null],
    "segment → destination",
  );
  // The drawer: a native <dialog> opened with showModal(), through the shared hook (the modal guard's two rules).
  const shellSrc = code("components/vox/AppShell.tsx");
  assert.match(shellSrc, /useModalDialog\(open, dialogRef, close\)/, "the drawer calls useModalDialog");
  assert.match(shellSrc, /\.showModal\(\)/, "the drawer opens with showModal()");
  assert.match(shellSrc, /useSelectedLayoutSegment\(\)/, "the current destination is the /compte layout's segment");
  ok("on: one labelled nav, the main is the skip target, one aria-current, agents + state words, account slot, no tabs, drawer via useModalDialog");

  // ── 3. Mutants ─────────────────────────────────────────────────────────────
  const base = voxShellProps("fr", voxShellAgents("fr", pageOf(AGENTS())), null);
  const red = (what: string, html: string, current: string | null, expect: RegExp) => {
    const p = shellProblems(html, current);
    assert.ok(p.length > 0, `mutant « ${what} » must be red`);
    assert.match(p.join("\n"), expect, `mutant « ${what} »: the right problem`);
    console.log(`  ✓ mutant red: ${what}`);
  };
  // A destination listed twice (two « Appels ») → two aria-current.
  const twice = { ...base, destinations: [...base.destinations, base.destinations[1]] };
  red("two aria-current", wrap("fr", h(VoxAppShellView, { ...twice, current: "calls" }, "x")), "calls", /2 aria-current/);
  const good = wrap("fr", h(VoxAppShellView, { ...base, current: "calls" }, "x"));
  red("the nav unlabelled", good.replace(/(<nav class="vx-app__nav") aria-label="[^"]+"/, "$1"), "calls", /without aria-label/);
  red("a second nav (the drawer's list as a nav)", good.replace("</dialog>", '<nav aria-label="x"></nav></dialog>'), "calls", /2 <nav>/);
  red("the main without the skip target", good.replace('<main id="vx-main"', "<main"), "calls", /#vx-main/);
  assert.deepEqual(shellProblems(good, "calls"), [], "control: the real shell is green");

  console.log("vox-app-shell: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
