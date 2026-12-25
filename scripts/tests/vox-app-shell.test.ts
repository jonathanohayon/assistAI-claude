// #725: the signed-in area's left-rail app shell (the approved sketch's look),
// behind the server CODE constant VOX_APP_SHELL_SERVED (lib/vox-app-shell-switch.ts).
//   0. the constant is false on this branch (the flip PR changes its line and
//      this pin); the harness's flip helper finds its ONE exact line; the root
//      layout, the /compte layout, the « Mes agents » deps and the render
//      functions read it on the server; NO client file's graph reaches the
//      module or names the constant (a planted client import / read → RED);
//   1. off means unchanged: the root layout renders the
//      public header, ONE <main id="vx-main"> and the footer; voxBodyFrame(false)
//      is that tree byte for byte; the /compte body is the page as is;
//      « Mes agents » renders today's tabs and no rail;
//   2. on: ONE labelled <nav>, the skip link's target is the shell's ONE main,
//      aria-current="page" on exactly ONE link (the current destination, or
//      the open agent; never « Documentation »), Documentation apart at the
//      bottom, the agents from the « Mes agents » reader (fail-open), the tabs
//      gone, the drawer a showModal() <dialog> through useModalDialog; the
//      segment → place / chrome maps;
//   3. VP fixes: (a) the plan line is short and wraps (never clipped), the
//      e-mail ellipsizes with its full value in a title; (b) collapsed, every
//      icon control keeps its label, which is its tooltip (shown on hover AND
//      keyboard focus), the current bar stays, the agents sub-list is not
//      rendered; (c) 5 agents with long names: ALL rendered in a sub-list of
//      bounded height that scrolls inside itself (the rail's main items
//      never scroll), names on one line, « Appels » within 720 px; (d) each
//      mark: a distinct non-colour shape per state + its word for screen readers;
//      PM: (1) inside the shell, no « Votre compte » PageHead label (one title);
//      (3) the plan line names what limits the account (days, minutes used
//      up, over), one case each; (4) layout + page in ONE React server render
//      → ONE connectors-page read (cache(); a child under react-server);
//   4. mutants: two aria-current, an unlabelled nav, a second nav, no skip
//      target, a clipping plan line, a lost tooltip (markup or CSS), an
//      unbounded agents sub-list, a shape shared by two states → RED.
// Mock data only (example.test names, +33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-app-shell.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxAccountBody } from "../../app/vox-site/[locale]/compte/account-frame";
import { voxLoadPage, type VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { loadConnectorsPageOnce } from "../../app/vox-site/[locale]/compte/page-once";
import { renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { loadVoxShellAgents, loadVoxShellPlan, voxShellAgents, voxShellPlanLine, voxShellProps } from "../../app/vox-site/[locale]/compte/shell-source";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import { AccountNav } from "../../components/vox/AccountNav";
import { voxAccountHeadLabel } from "../../components/vox/app-shell-switch";
import { VOX_RAIL_AGENTS_ROWS, VOX_RAIL_STATES, VoxAppShell, VoxAppShellView, voxShellCurrentOf, type VoxAppShellProps } from "../../components/vox/AppShell";
import { PublicChrome, VoxBodyChrome, voxChromeOf } from "../../components/vox/BodyChrome";
import { voxBodyFrame } from "../../components/vox/body-frame";
import { voxMessages, voxT } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { PageHead } from "../../components/vox/Section";
import { SkipLink } from "../../components/vox/Shell";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { DEFAULT_CONNECTOR_LIMITS } from "../../lib/connectors/limits";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { siteTrialTerms, TRIAL_SECONDS_LIMIT } from "../../lib/trial";
import { VOX_APP_SHELL_OFF_LINE, VOX_APP_SHELL_ON_LINE, VOX_APP_SHELL_SERVED, VOX_APP_SHELL_SOURCE, voxAppShellFlippedOn } from "../../lib/vox-app-shell-switch";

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
const LONG = "Standard téléphonique du cabinet dentaire de la rue des Lilas, ouvert le samedi";
const FIVE_LONG = () => [0, 1, 2, 3, 4].map((i) => conn({ name: `${LONG} ${i + 1}`, numberE164: `+3310000001${i}`, state: (["online", "off", "unreachable", "setup_incomplete", "rebooting"] as const)[i] as ConnectorView["state"] }));
const deps = (page: ConnectorsPageView | null, userId: string | null = "user-mock"): VoxAccountDeps => ({
  userId: async () => userId,
  isAdmin: async () => false,
  loadPage: async () => page,
  env: { CLIENT_AGENT: "all" },
});
const EMAIL = "camille.martin.tres-longue-adresse@cabinet-exemple.example.test";
const NOW = new Date("2026-12-15T10:00:00.000Z");
const signOut = async () => {};
const props = (l: VoxLocale, connectors: ConnectorView[] = AGENTS(), plan: string | null = "Essai · 9 jours") => ({
  ...voxShellProps(l, voxShellAgents(l, pageOf(connectors)), { email: EMAIL, plan }),
  signOutAction: signOut,
});
type Place = { section: "agents" | "calls" | "billing" | "settings" | null; agentId: string | null; newAgent?: boolean; icons: boolean };
const shellHtml = (l: VoxLocale, p: Omit<VoxAppShellProps, "children">, place: Place, page: ReactNode = h("h1", null, "Page title")) =>
  wrap(l, h("div", null, h(SkipLink, { locale: l }), h(VoxAppShellView, { ...p, ...place }, page)));

/** The shell's own invariants over its markup (the mutants below turn each red). */
function shellProblems(html: string, expectCurrent: boolean): string[] {
  const p: string[] = [];
  const navs = [...html.matchAll(/<nav\b[^>]*>/g)].map((m) => m[0]);
  if (navs.length !== 1) p.push(`${navs.length} <nav> landmarks, want 1`);
  if (navs.some((t) => !/aria-label="[^"]+"/.test(t))) p.push("a <nav> without aria-label");
  const currents = count(html, /aria-current="page"/g);
  if (expectCurrent && currents !== 1) p.push(`${currents} aria-current="page", want exactly 1`);
  if (!expectCurrent && currents !== 0) p.push(`${currents} aria-current="page" with no current place`);
  if (/data-docs[^>]*>\s*<a[^>]*aria-current/.test(html)) p.push("Documentation is aria-current");
  if (count(html, /<main\b/g) !== 1) p.push("not exactly one <main>");
  if (!/<main id="vx-main"/.test(html)) p.push("the skip link's target #vx-main is not the main");
  return p;
}

/** (b) Collapsed: every link / button of the rail has a non-empty accessible name AND a tooltip (its .vx-app__label, shown by vox.css). */
function collapsedProblems(railHtml: string): string[] {
  const p: string[] = [];
  for (const m of railHtml.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const [, tag, attrs, inner] = m;
    const label = /aria-label="[^"]+"/.test(attrs) || /class="vx-(app__label|sr)">[^<]+</.test(inner);
    if (!label) p.push(`${tag} without an accessible name: ${attrs}`);
    if (!/class="vx-app__label"[^>]*>[^<]+</.test(inner)) p.push(`${tag} without a tooltip (its .vx-app__label): ${attrs}`);
  }
  return p;
}
/** (b) The CSS that turns a collapsed control's label into its tooltip, on hover AND on keyboard focus. */
function tooltipCssProblems(section: string): string[] {
  const p: string[] = [];
  const rule = [...section.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => /\[data-rail="icons"\] :is\([^)]*\.vx-app__item[^)]*\.vx-app__out[^)]*\.vx-app__mark[^)]*\):is\(:hover, :focus-visible\) \.vx-app__label/.test(m[1]));
  if (!rule) return ["no collapsed tooltip rule (hover + focus-visible → the label)"];
  if (!/clip-path:\s*none/.test(rule[2]) || !/width:\s*max-content/.test(rule[2])) p.push("the tooltip rule does not show the label");
  if (!/background:\s*var\(--vx-inverse\)/.test(rule[2])) p.push("the tooltip has no ground");
  return p;
}
/** The body of the FIRST `@media <query> {` block of the css (braces matched), or null. */
function mediaBody(css: string, query: string): string | null {
  const at = css.indexOf(`@media ${query} {`);
  if (at < 0) return null;
  const open = css.indexOf("{", at);
  let depth = 1;
  let j = open + 1;
  while (j < css.length && depth > 0) {
    if (css[j] === "{") depth++;
    else if (css[j] === "}") depth--;
    j++;
  }
  return css.slice(open + 1, j - 1);
}
const TALL = "(min-width: 56.25rem) and (min-height: 36rem)";
const SHORT = "(min-width: 56.25rem) and (max-height: 35.99rem)";
/**
 * A short wide screen (a landscape phone: 932 × 430, 844 × 390 get the rail): the rail, expanded AND
 * collapsed, scrolls; the collapsed rail stops scrolling (tooltips beside it) only when tall enough.
 */
function shortHeightProblems(section: string): string[] {
  const p: string[] = [];
  const short = mediaBody(section, SHORT);
  if (!short || !/overflow-y:\s*auto/.test(decls(short, ".vx-app[data-rail] .vx-app__rail"))) p.push("on a short screen the rail (both modes) does not scroll");
  const tall = mediaBody(section, TALL);
  const visible = (css: string) => /overflow:\s*visible/.test(decls(css, '.vx-app[data-rail="icons"] .vx-app__rail'));
  if (!tall || !visible(tall)) p.push("no tall-screen rule lets the collapsed rail's tooltips overflow");
  const outside = tall ? section.replace(tall, "") : section;
  if (visible(outside)) p.push("the collapsed rail stops scrolling outside the tall-screen rule (clipped on a landscape phone)");
  if (/overflow:\s*visible/.test(decls(section, ".vx-app__rail"))) p.push("the expanded rail never scrolls");
  return p;
}
/** (c) The agents sub-list scrolls inside a bounded box; the rail's main items never do. */
function boundedScrollProblems(section: string): string[] {
  const p: string[] = [];
  const sub = decls(section, ".vx-app .vx-app__sub");
  if (!/overflow-y:\s*auto/.test(sub)) p.push("the agents sub-list does not scroll inside itself");
  const max = /max-block-size:\s*min\(calc\(var\(--vx-hit\) \* ([\d.]+) \+ var\(--vx-space-4\)\), max\((\d+)vh, 100vh - 20\.5rem\)\)/.exec(sub);
  if (!max) p.push("the agents sub-list has no bounded height");
  else if (Number(max[1]) !== VOX_RAIL_AGENTS_ROWS) p.push(`the bound (${max[1]} rows) is not VOX_RAIL_AGENTS_ROWS (${VOX_RAIL_AGENTS_ROWS})`);
  for (const sel of [".vx-app__nav", ".vx-app__list", ".vx-app .vx-app__list--end", ".vx-app__group"]) {
    if (/overflow|max-(block-size|height)/.test(decls(section, sel))) p.push(`${sel} scrolls or is bounded (only the agents sub-list may)`);
  }
  return p;
}

// ── vox.css: the shell's section ─────────────────────────────────────────────
const CSS = read("app/vox-site/vox.css");
const RAW_SECTION = CSS.slice(CSS.indexOf("#725: the signed-in app shell"));
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
/** The shell's CSS, comments removed (its first comment is cut open by the slice: start after it). */
const SECTION = noComments(RAW_SECTION.slice(RAW_SECTION.indexOf("*/") + 2));
/** The declarations of one exact selector in the section (all its blocks joined). */
const decls = (css: string, selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(",").map((s) => s.trim()).includes(selector))
    .map((m) => m[2])
    .join(";");
/** (d) A dot's non-colour shape: radius, border style, ring, fill or not. */
function dotShape(css: string, state: string): string {
  const d = decls(css, `.vx-app__dot[data-state="${state}"]`);
  return [/clip-path:\s*polygon/.test(d) ? "diamond" : "round", /dashed/.test(d) ? "dashed" : /dotted/.test(d) ? "dotted" : "", /box-shadow/.test(d) ? "ring" : "", /background/.test(d) ? "filled" : "hollow"].join("/");
}
const clips = (d: string) => /white-space:\s*nowrap|text-overflow:\s*ellipsis|overflow:\s*hidden/.test(d);

// ── The client graph walker (the realtime-client-safe / engine-prices-client-graph pattern) ──
const SRC_RE = /\.(ts|tsx|js|jsx|mjs)$/;
function walkDir(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walkDir(p, out);
    else if (SRC_RE.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}
const stripAll = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const VALUE_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^;]*?\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']/gm;
/**
 * Every "use client" file under app/, components/ and lib/ and EVERYTHING it value-imports from the
 * repo (transitively): none may be lib/vox-app-shell-switch.ts nor name VOX_APP_SHELL_SERVED in code.
 * `plant` adds an import or a line to one file (the mutants).
 */
function clientLeaks(plant?: { file: string; spec?: string; text?: string }): { problems: string[]; clientFiles: number; serverReach: boolean } {
  const files = ["app", "components", "lib"].flatMap((d) => walkDir(path.join(ROOT, d), []));
  const known = new Set(files);
  const codeOf = new Map<string, string>();
  for (const f of files) {
    let src = readFileSync(f, "utf8");
    const r = path.relative(ROOT, f);
    if (plant && r === plant.file) src += plant.spec ? `\nimport "${plant.spec}";\n` : `\n${plant.text}\n`;
    codeOf.set(f, src);
  }
  const resolveSpec = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else return null;
    for (const c of [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs"].map((e) => base + e), ...["index.ts", "index.tsx"].map((i) => path.join(base, i))]) if (known.has(c)) return c;
    return null;
  };
  const reach = (entry: string): Map<string, string> => {
    const via = new Map<string, string>([[entry, entry]]);
    const stack = [entry];
    while (stack.length) {
      const f = stack.pop()!;
      for (const m of stripAll(codeOf.get(f)!).matchAll(VALUE_IMPORT)) {
        const r = resolveSpec(f, (m[1] ?? m[2])!);
        if (r && !via.has(r)) {
          via.set(r, via.get(f)!);
          stack.push(r);
        }
      }
    }
    return via;
  };
  const READER = path.join(ROOT, "lib", "vox-app-shell-switch.ts");
  const clients = files.filter((f) => /^\s*["']use client["']/.test(stripAll(codeOf.get(f)!)));
  const problems = new Set<string>();
  for (const c of clients) {
    for (const [f] of reach(c)) {
      const r = path.relative(ROOT, f);
      if (f === READER) problems.add(`${path.relative(ROOT, c)} reaches lib/vox-app-shell-switch.ts`);
      else if (/VOX_APP_SHELL_SERVED/.test(stripAll(codeOf.get(f)!))) problems.add(`${path.relative(ROOT, c)} reaches ${r}, which names VOX_APP_SHELL_SERVED`);
    }
  }
  const serverReach = reach(path.join(ROOT, "app", "vox-site", "[locale]", "layout.tsx")).has(READER);
  return { problems: [...problems], clientFiles: clients.length, serverReach };
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 0. The server code constant ────────────────────────────────────────────
  assert.equal(VOX_APP_SHELL_SERVED, true, "PIN: the shell is served ON (PR 2 of #725, VP-approved; OFF = flip this line and the constant's back)");
  const switchSrc = read(VOX_APP_SHELL_SOURCE);
  assert.equal(switchSrc.split(VOX_APP_SHELL_ON_LINE).length, 2, "the module holds the ON line exactly once (served ON)");
  assert.throws(() => voxAppShellFlippedOn(switchSrc), /exactly one/, "already ON: the flip helper refuses (the main build is the ON app; no copy needed)");
  // The flip from OFF still works (an OFF tree, e.g. a revert of PR 2).
  const offSrc = switchSrc.replace(VOX_APP_SHELL_ON_LINE, VOX_APP_SHELL_OFF_LINE);
  const flipped = voxAppShellFlippedOn(offSrc);
  assert.ok(flipped.includes(VOX_APP_SHELL_ON_LINE) && !flipped.includes(VOX_APP_SHELL_OFF_LINE), "the flip helper turns the OFF line ON");
  assert.equal(flipped, switchSrc, "and changes nothing else");
  assert.throws(() => voxAppShellFlippedOn(offSrc.replace(VOX_APP_SHELL_OFF_LINE, "export const VOX_APP_SHELL_SERVED = false;")), /exactly one/, "mutant red: a rewritten line throws (never a silent OFF copy)");
  assert.throws(() => voxAppShellFlippedOn(offSrc + "\n" + VOX_APP_SHELL_OFF_LINE), /exactly one/, "mutant red: a duplicated line throws");
  assert.doesNotMatch(code(VOX_APP_SHELL_SOURCE), /process\.env|\bimport\b/, "no env read, no import");
  /** Whether a React element tree (not rendered: function components unexpanded) holds an element of this type. */
  const holds = (node: unknown, type: unknown): boolean => {
    if (Array.isArray(node)) return node.some((n) => holds(n, type));
    if (!isValidElement(node)) return false;
    return node.type === type || holds((node.props as { children?: unknown }).children, type);
  };
  for (const l of VOX_LOCALES) {
    const tree = (await VoxRootLayout({ children: h("p", { "data-page": "" }, "x"), params: Promise.resolve({ locale: l }) })) as ReactElement;
    // Served ON (PR 2 of #725): the root layout hands its body to the per-segment chrome.
    assert.equal(holds(tree, VoxBodyChrome), true, `${l}: served ON, the root layout's body is the per-segment chrome`);
    // Presence control both ways: the OFF frame is today's body (no chrome), the ON frame holds it.
    assert.equal(holds(h("div", null, voxBodyFrame(false, { header: null, footer: null, children: null })), VoxBodyChrome), false, "off: no body chrome (today's body)");
    assert.ok(holds(h("div", null, voxBodyFrame(true, { header: null, footer: null, children: null })), VoxBodyChrome), "presence control: on, the body chrome is there");
  }
  for (const f of ["app/vox-site/[locale]/layout.tsx", "app/vox-site/[locale]/compte/layout.tsx", "app/vox-site/[locale]/compte/account-source.ts", "app/vox-site/[locale]/compte/render.tsx", "app/vox-site/[locale]/compte/_calls/render.tsx", "app/vox-site/[locale]/compte/billing-render.tsx", "app/vox-site/[locale]/compte/settings-render.tsx"]) {
    assert.match(code(f), /VOX_APP_SHELL_SERVED/, `${f}: reads the constant (server)`);
    assert.doesNotMatch(code(f), /process\.env\.VOX_APP_SHELL/, `${f}: no env read`);
  }
  ok("constant: true (pinned, served ON); the flip helper still flips an OFF tree and refuses an ON one; the server files read it, no env");

  // The client graph never reaches the reader nor the env name (comments stripped: what a bundle ships).
  const leaks = clientLeaks();
  assert.deepEqual(leaks.problems, [], "no client file reaches the switch module or names the constant");
  assert.ok(leaks.clientFiles > 20, `presence: the walker sees the client files (${leaks.clientFiles})`);
  assert.ok(leaks.serverReach, "presence: the root layout's graph DOES reach the reader (the walker follows imports)");
  const planted = clientLeaks({ file: "components/vox/BodyChrome.tsx", spec: "@/lib/vox-app-shell-switch" });
  assert.ok(planted.problems.some((p) => /BodyChrome/.test(p) && /vox-app-shell-switch/.test(p)), "mutant red: a client file importing the reader is seen");
  const plantedName = clientLeaks({ file: "components/vox/AppShell.tsx", text: "const x = VOX_APP_SHELL_SERVED;" });
  assert.ok(plantedName.problems.some((p) => /AppShell\.tsx/.test(p)), "mutant red: a client file reading the env name is seen");
  ok(`client graph: ${leaks.clientFiles} client files + their imports never reach the switch module; planted import / read → RED`);

  // ── 1. Off = unchanged ─────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const html = renderToStaticMarkup((await VoxRootLayout({ children: h("p", { "data-page": "" }, "x"), params: Promise.resolve({ locale: l }) })) as ReactElement);
    assert.equal(count(html, /<header class="vx-top"/g), 1, `${l}: the public header`);
    assert.equal(count(html, /<footer class="vx-foot"/g), 1, `${l}: the footer`);
    assert.match(html, /<main id="vx-main"><p data-page="">x<\/p><\/main>/, `${l}: ONE main around the page`);
    assert.doesNotMatch(html, /data-app-shell/, `${l}: no app shell`);
    assert.ok(html.indexOf('href="#vx-main"') < html.indexOf("<header"), `${l}: the skip link first`);
  }
  const parts = { header: h("header", { className: "vx-top" }, "H"), footer: h("footer", null, "F"), children: h("p", null, "C") };
  const today = renderToStaticMarkup(h("div", null, parts.header, h("main", { id: "vx-main" }, parts.children), parts.footer));
  assert.equal(renderToStaticMarkup(h("div", null, voxBodyFrame(false, parts))), today, "body frame off = header, main, footer");
  assert.equal(renderToStaticMarkup(h("div", null, h(PublicChrome, parts))), today, "the public chrome on = the same tree");
  const page = h("p", { "data-page": "" }, "page");
  assert.equal(voxAccountBody(null, page), page, "/compte off: the page itself, no shell");
  // The /compte layout still mounts #537's guard itself (scripts/tests/email-unverified-guard.test.ts) and reads nothing more off.
  const layoutSrc = code("app/vox-site/[locale]/compte/layout.tsx");
  assert.match(layoutSrc, /<EmailUnverifiedGuard site="vox" locale=\{locale\} email=\{email\} \/>/);
  assert.match(layoutSrc, /if \(VOX_APP_SHELL_SERVED\) \{[\s\S]*loadVoxShellRail\([\s\S]*voxShellRailAction\.bind[\s\S]*\}/, "the rail's reads (and its re-read action) happen only with the switch on");
  for (const l of VOX_LOCALES) {
    // The OFF render, explicitly (served ON since PR 2).
    const html = wrap(l, await renderAgentsPage(l, deps(pageOf(AGENTS())), false));
    assert.match(html, /<nav class="vx-wrap vx-accnav" aria-label="[^"]+">/, `${l}: the tabs`);
    assert.equal(count(html, /data-section="/g), 4, `${l}: four tabs`);
    assert.match(html, /aria-current="page" data-section="agents"/, `${l}: « Mes agents » current`);
    assert.doesNotMatch(html, /vx-app|data-app-shell/, `${l}: no rail`);
  }
  ok("off: root layout = header + one main + footer; /compte body = the page; the tabs render, no rail");

  // ── 2. On ──────────────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const t = voxMessages(l).Vox;
    const agents = voxShellAgents(l, pageOf(AGENTS()));
    assert.deepEqual(
      agents.map((a) => [a.name, a.state, a.stateLabel]),
      [
        ["agent-commandes", "online", t.kit.pill.online],
        ["faq-mock", "unreachable", t.kit.pill.unreachable],
        ["sans-numero", "setup_incomplete", t.kit.pill.setup_incomplete],
        [t.account.agents.defaultName, "off", t.kit.pill.off],
      ],
      `${l}: agents + state looks + words (a numberless agent is « À terminer », the derived card its default name)`,
    );
    const p = props(l);
    for (const section of ["agents", "calls", "billing", "settings"] as const) {
      const html = shellHtml(l, p, { section, agentId: null, icons: false });
      assert.deepEqual(shellProblems(html, true), [], `${l} ${section}: the shell's invariants`);
      assert.match(html, new RegExp(`data-section="${section}"><a class="vx-app__item" aria-current="page" href="/${l}/compte/[a-z]+"`), `${l}: aria-current on ${section}`);
      assert.match(html, /<main id="vx-main" class="vx-app__main"><h1>Page title<\/h1><\/main>/, `${l}: the page's h1 is the main's title`);
    }
    // An open agent: the bar on its row, « Mes agents » bold only (data-ancestor).
    const open = shellHtml(l, p, { section: "agents", agentId: p.agents[1].id, icons: false });
    assert.deepEqual(shellProblems(open, true), []);
    assert.match(open, new RegExp(`data-agent="${p.agents[1].id}"><a class="vx-app__agent" aria-current="page"`), `${l}: the open agent is current`);
    assert.match(open, /data-section="agents"><a class="vx-app__item" data-ancestor=""/, `${l}: « Mes agents » is its ancestor`);
    const html = shellHtml(l, p, { section: "calls", agentId: null, icons: false });
    assert.match(html, /<nav class="vx-app__nav" aria-label="[^"]+">/, `${l}: the rail's nav is labelled`);
    assert.match(html, /data-section="agents">.*?<div class="vx-app__group"><ul class="vx-app__sub" aria-label="[^"]+" data-agents-scroll="true">/, `${l}: the agents sit under « Mes agents »`);
    assert.match(html, new RegExp(`</ul><a class="vx-app__agent vx-app__agent--new" data-new-agent="true" href="/${l}/compte/agents/nouveau">`), `${l}: « Nouvel agent », a quiet link after the agents' box`);
    // Documentation apart, at the bottom: its own list after the destinations' list, before the account block.
    assert.match(html, /<\/ul><ul class="vx-app__list vx-app__list--end"><li data-docs="true"><a class="vx-app__item" href="\/[a-z]+\/aide">/, `${l}: Documentation apart, never current`);
    assert.ok(html.indexOf("vx-app__list--end") < html.indexOf('class="vx-app__account"'), `${l}: Documentation above the account block`);
    assert.match(html, /<form class="vx-app__out-form" action="[^"]+"><button type="submit" class="vx-app__out" data-leaves-page="">/, `${l}: the sign-out form`);
    assert.match(html, /<button type="button" class="vx-app__menu" aria-haspopup="dialog" aria-expanded="false">/, `${l}: the menu button`);
    assert.match(html, /<dialog class="vx-app__drawer" aria-labelledby="[^"]+">/, `${l}: the drawer is a labelled native <dialog>`);
    assert.deepEqual(shellProblems(shellHtml(l, p, { section: null, agentId: null, icons: false }), false), [], `${l}: no place → no aria-current`);
    assert.equal(renderToStaticMarkup(h(AccountNav, { locale: l, current: "agents", shell: true })), "", `${l}: no tabs in the shell`);
    assert.notEqual(renderToStaticMarkup(h(AccountNav, { locale: l, current: "agents", shell: false })), "", `${l}: presence control: the tabs off`);
  }
  assert.equal((await loadVoxShellAgents("fr", deps(pageOf(AGENTS())))).length, 4);
  assert.deepEqual(await loadVoxShellAgents("fr", deps(pageOf(AGENTS()), null)), [], "no session → none");
  assert.deepEqual(await loadVoxShellAgents("fr", deps(null)), [], "no page → none");
  assert.deepEqual(await loadVoxShellAgents("fr", { ...deps(null), loadPage: async () => Promise.reject(new Error("db down")) }), [], "a read error → none");
  assert.match(code("app/vox-site/[locale]/compte/shell-source.ts"), /deps\.loadPage\(userId\)/, "the same reader as « Mes agents »");
  const sh = props("fr");
  const bodyEl = voxAccountBody(sh, "page");
  assert.ok(isValidElement(bodyEl) && bodyEl.type === VoxAppShell && (bodyEl.props as { children: ReactNode }).children === "page", "on: the page inside VoxAppShell");
  const bodyOn = voxBodyFrame(true, parts);
  assert.ok(isValidElement(bodyOn) && bodyOn.type === VoxBodyChrome, "on: the root body chrome decides per segment (/compte has its own shell)");
  assert.equal(voxChromeOf("compte"), "app");
  for (const s of [null, "tarifs", "aide", "connexion", "comptes"]) assert.equal(voxChromeOf(s), "public", `${s}: public chrome`);
  assert.deepEqual(
    [["agents"], ["appels"], ["appels", "abc"], ["facturation"], ["parametres"], [], ["agents", "nouveau"], ["agents", "a%20b"]].map(voxShellCurrentOf),
    [
      { section: "agents", agentId: null, newAgent: false },
      { section: "calls", agentId: null, newAgent: false },
      { section: "calls", agentId: null, newAgent: false },
      { section: "billing", agentId: null, newAgent: false },
      { section: "settings", agentId: null, newAgent: false },
      { section: null, agentId: null, newAgent: false },
      { section: "agents", agentId: null, newAgent: true },
      { section: "agents", agentId: "a b", newAgent: false },
    ],
    "segments → place (the wizard: « Nouvel agent »)",
  );
  // The wizard (/compte/agents/nouveau): the current mark on « Nouvel agent », « Mes agents » neither current nor marked.
  for (const l of VOX_LOCALES) {
    const p = props(l);
    const wiz = shellHtml(l, p, { section: "agents", agentId: null, newAgent: true, icons: false });
    assert.deepEqual(shellProblems(wiz, true), [], `${l} wizard: the shell's invariants (exactly one aria-current)`);
    const wizRail = wiz.slice(wiz.indexOf("<aside"), wiz.indexOf("</aside>"));
    assert.match(wizRail, new RegExp(`<a class="vx-app__agent vx-app__agent--new" aria-current="page" data-new-agent="true" href="/${l}/compte/agents/nouveau">`), `${l} wizard: « Nouvel agent » is current`);
    assert.match(wizRail, new RegExp(`data-section="agents"><a class="vx-app__item" href="/${l}/compte/agents">`), `${l} wizard: « Mes agents » neither current nor marked (no data-ancestor)`);
    // Presence control: on « Mes agents » itself, « Nouvel agent » is not current.
    const list = shellHtml(l, p, { section: "agents", agentId: null, icons: false });
    assert.match(list, /<a class="vx-app__agent vx-app__agent--new" data-new-agent="true"/, `${l} control: on the list, « Nouvel agent » is not current`);
    assert.match(list, /data-section="agents"><a class="vx-app__item" aria-current="page"/, `${l} control: on the list, « Mes agents » is current`);
    // Mutant: the wizard flag dropped → « Mes agents » current again → the wizard check is RED.
    assert.doesNotMatch(list.slice(list.indexOf("<aside"), list.indexOf("</aside>")), /vx-app__agent--new" aria-current="page"/, `${l} mutant red: without the flag the wizard check fails`);
  }
  ok("wizard: « Nouvel agent » current, « Mes agents » neither current nor marked; the list page: « Mes agents »");
  const shellSrc = code("components/vox/AppShell.tsx");
  assert.match(shellSrc, /useModalDialog\(open, dialogRef, close, closeRef\)/, "the drawer calls useModalDialog");
  assert.match(shellSrc, /\.showModal\(\)/, "the drawer opens with showModal()");
  assert.doesNotMatch(SECTION, /:has\(/, "no :has() hiding of the public header");
  assert.match(SECTION, /@media \(min-width: 56\.25rem\) \{\n    \.vx-app \{/, "the rail at the kit's one breakpoint");
  assert.match(decls(SECTION, ".vx-app__rail"), /background:\s*var\(--vx-surface-raised\)/, "a white rail");
  ok("on: one labelled nav, the main is the skip target, one aria-current, Documentation apart, agents from the same reader, drawer via useModalDialog");

  // ── 3a. The account block: the plan line never clips, the e-mail may ────────
  // PM (3): the line names what actually limits the account (lib/trial.ts's rule); one case each.
  const LIMIT = TRIAL_SECONDS_LIMIT;
  const plan = (status: string, endsAt: string | null, used = 0, role: string | null = null, l: VoxLocale = "fr") =>
    voxShellPlanLine(l, { subscriptionStatus: status, trialEndsAt: endsAt, role }, used, NOW);
  const IN_9 = "2026-12-24T09:00:00.000Z";
  assert.equal(plan("trialing", IN_9), "Essai · 9 jours", "days and minutes left → the days");
  assert.equal(plan("trialing", "2026-12-15T12:00:00.000Z"), "Essai · 1 jour", "singular");
  assert.equal(plan("trialing", IN_9, 0, null, "en"), "Trial · 9 days");
  assert.equal(plan("trialing", null), `Essai · ${siteTrialTerms("vox").days} jours`, "no end stored → the vox trial length");
  assert.equal(plan("trialing", IN_9, LIMIT), "Essai · minutes épuisées", "minutes used up (the gate's cause) → minutes, not days");
  assert.equal(plan("trialing", IN_9, LIMIT + 600), "Essai · minutes épuisées", "over the limit → minutes");
  assert.equal(plan("trialing", IN_9, LIMIT - 30), "Essai · minutes épuisées", "under a minute left (0 minutes) → minutes");
  assert.equal(plan("trialing", IN_9, LIMIT, null, "en"), "Trial · minutes used up");
  assert.equal(plan("trialing", IN_9, LIMIT - 60), "Essai · 9 jours", "control: exactly one minute left → still the days");
  assert.equal(plan("trialing", "2026-12-14T00:00:00.000Z"), "Essai terminé", "time up → over");
  assert.equal(plan("trialing", "2026-12-14T00:00:00.000Z", LIMIT), "Essai terminé", "time up wins over minutes (the gate's order)");
  assert.equal(plan("trial_paused", null), "Essai terminé", "paused → over");
  assert.equal(plan("trialing", IN_9, LIMIT, "admin"), null, "an admin never runs out: no line");
  for (const st of ["active", "expired", "whatever"]) assert.equal(plan(st, null), null, `${st}: no plan line`);
  // The loader: the billing page's reads; the count only while trialing; fail-open.
  let counted = 0;
  const planDeps = (status: string, used: number) => ({
    userId: async () => "u",
    loadAccount: async () => ({ subscriptionStatus: status, trialEndsAt: IN_9, role: null }),
    trialSecondsUsed: async () => {
      counted++;
      return used;
    },
    now: () => NOW,
  });
  assert.equal(await loadVoxShellPlan("fr", planDeps("trialing", 0)), "Essai · 9 jours");
  assert.equal(await loadVoxShellPlan("fr", planDeps("trialing", LIMIT)), "Essai · minutes épuisées");
  assert.equal(counted, 2);
  assert.equal(await loadVoxShellPlan("fr", planDeps("active", 0)), null);
  assert.equal(counted, 2, "no trial count read for a non-trial account");
  assert.equal(await loadVoxShellPlan("fr", { ...planDeps("trialing", 0), loadAccount: async () => Promise.reject(new Error("db down")) }), null, "fail-open (account)");
  assert.equal(await loadVoxShellPlan("fr", { ...planDeps("trialing", 0), trialSecondsUsed: async () => Promise.reject(new Error("db down")) }), null, "fail-open (count)");
  assert.equal(await loadVoxShellPlan("fr", { ...planDeps("trialing", 0), userId: async () => null }), null, "no session");
  for (const l of VOX_LOCALES) {
    for (let d = 1; d <= 30; d++) {
      for (const used of [0, LIMIT]) {
        const line = plan("trialing", new Date(NOW.getTime() + d * 86_400_000).toISOString(), used, null, l)!;
        assert.ok(line.length <= 24, `${l}: « ${line} » is a short form`);
      }
    }
  }
  const acct = shellHtml("fr", props("fr"), { section: "agents", agentId: null, icons: false });
  assert.ok(acct.includes(`<p class="vx-app__email" title="${esc(EMAIL)}" data-account-email="true">${esc(EMAIL)}</p>`), "the e-mail carries its full value in a title");
  assert.match(acct, /<p class="vx-app__plan" data-account-plan="true">Essai · 9 jours<\/p>/);
  assert.ok(!clips(decls(SECTION, ".vx-app__plan")), "the plan line wraps (no nowrap, no ellipsis, no hidden overflow)");
  assert.ok(clips(decls(SECTION, ".vx-app__email")), "presence control: the e-mail rule does ellipsize");
  ok("(a) plan line short and wrapping; the e-mail ellipsizes with a title");

  // ── 3b. Collapsed rail ─────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const p = props(l);
    for (const place of [
      { section: "calls", agentId: null },
      { section: "agents", agentId: p.agents[0].id },
    ] as const) {
      const html = shellHtml(l, p, { ...place, icons: true });
      const rail = html.slice(html.indexOf('<aside class="vx-app__rail"'), html.indexOf("</aside>"));
      assert.deepEqual(collapsedProblems(rail), [], `${l}: every icon has a name + a tooltip`);
      assert.match(rail, new RegExp(`<a class="vx-mark vx-app__mark" aria-label="${esc(voxT(l)("shell.homeLabel"))}" href="/${l}"><span class="vx-app__mark-full">`), `${l}: the mark is named`);
      assert.equal(count(rail, /aria-current="page"/g), 1, `${l}: the current marker stays (on the destination itself)`);
      assert.match(rail, new RegExp(`data-section="${place.section}"><a class="vx-app__item" aria-current="page"`));
      assert.doesNotMatch(rail, /vx-app__sub|data-agent=/, `${l}: the agents sub-list has no collapsed form`);
      assert.match(html, /data-rail="icons"/);
    }
  }
  const iconsCss = noComments(RAW_SECTION.slice(RAW_SECTION.indexOf("(b) collapsed")).replace(/^[^*]*\*\//, ""));
  assert.doesNotMatch(iconsCss, /\[data-rail="icons"\][^{]*(::before|aria-current)/, "no collapsed rule touches the current bar");
  assert.match(decls(SECTION, '.vx-app__item[aria-current="page"]::before'), /background:\s*var\(--vx-accent\)/, "the bar is a rule of its own");
  assert.deepEqual(tooltipCssProblems(SECTION), [], "the label is the tooltip on hover AND keyboard focus");
  const collapsedRail = (() => {
    const html = shellHtml("fr", props("fr"), { section: "calls", agentId: null, icons: true });
    return html.slice(html.indexOf("<aside"), html.indexOf("</aside>"));
  })();
  assert.doesNotMatch(collapsedRail, /<(a|button)\b[^>]*\btitle="/, "no native title on a collapsed control (it would double the tooltip, and shows on hover only)");
  ok("(b) collapsed: names + tooltips, the current bar stays, no agents sub-list");

  // ── 3b'. Short wide screens (landscape phones get the rail) ─────────────────
  assert.deepEqual(shortHeightProblems(SECTION), [], "short screen: the rail scrolls in both modes; collapsed stops scrolling only when tall");
  assert.match(decls(SECTION, ".vx-app__rail"), /overflow-y:\s*auto/, "the expanded rail scrolls at any height (account block reachable at 932 × 430)");
  // The collapsed rail's height: head (mark 44 + collapse 44 + 8 gap + 24 padding), 4 destinations + Documentation
  // (5 × 44 + 4 × 4 + 24 apart), the account block (16 margin + 16 padding + 36 avatar + 8 + 44 sign-out), 16 at the bottom.
  const collapsedHeight = 44 + 44 + 8 + 24 + 5 * 44 + 4 * 4 + 24 + 16 + 16 + 36 + 8 + 44 + 16;
  assert.ok(collapsedHeight <= 36 * 16, `the collapsed rail (${collapsedHeight} px) fits the tall threshold (576 px): no clipping above it`);
  assert.ok(932 >= 900 && 430 < 36 * 16, "932 × 430: the rail, in the short (scrolling) mode");
  assert.ok(844 < 900, "844 × 390: under the breakpoint, the top bar + drawer (the drawer scrolls: overflow-y auto)");
  assert.match(decls(SECTION, ".vx-app__drawer"), /overflow-y:\s*auto/, "the drawer scrolls on a short screen");
  ok(`short wide screens: the rail scrolls (expanded and collapsed); tooltips beside the icons from 576 px tall (collapsed rail ${collapsedHeight} px)`);

  // ── 3c. Five agents with long names at 1280 × 720 ──────────────────────────
  for (const l of VOX_LOCALES) {
    const fiveProps = props(l, FIVE_LONG());
    const five = fiveProps.agents;
    const html = shellHtml(l, fiveProps, { section: "agents", agentId: five[4].id, icons: false });
    const rail = html.slice(html.indexOf('<aside class="vx-app__rail"'), html.indexOf("</aside>"));
    const sub = rail.slice(rail.indexOf('<ul class="vx-app__sub"'), rail.indexOf("</ul>", rail.indexOf('<ul class="vx-app__sub"')));
    assert.match(sub, /^<ul class="vx-app__sub" aria-label="[^"]+" data-agents-scroll="true">/, `${l}: the agents' own scroll box`);
    assert.equal(count(sub, /data-agent="/g), 5, `${l}: all five agents, no cap`);
    for (const a of five) assert.ok(sub.includes(`title="${esc(a.name)}"`), `${l}: the full name in a title`);
    assert.match(sub, new RegExp(`data-agent="${five[4].id}"><a class="vx-app__agent" aria-current="page"`), `${l}: the open (fifth) agent marked`);
    assert.doesNotMatch(rail, /data-all-agents|vx-app__agent--all/, `${l}: no « Tous les agents » row any more`);
  }
  assert.deepEqual(boundedScrollProblems(SECTION), [], "(c) the sub-list scrolls inside a bounded box, the main items do not");
  // « Appels » in sight: the mark's 68 px, « Mes agents », the bounded box (+ its 16 px padding), « Nouvel agent », margins.
  const box = VOX_RAIL_AGENTS_ROWS * 44 + 16;
  assert.equal(VOX_RAIL_AGENTS_ROWS, DEFAULT_CONNECTOR_LIMITS.paid, "every agent an account may have shows whole: no row is cut (25/12)");
  assert.ok(68 + 44 + 4 + box + 44 + 8 + 4 + 44 <= 568, "« Appels » ends within 568 px (a small phone), whatever the agent count");
  assert.ok(clips(decls(SECTION, ".vx-app__name")) && /white-space:\s*nowrap/.test(decls(SECTION, ".vx-app__name")), "a name never wraps (one 44 px row)");
  ok(`(c) 5 long agents: all in a ${VOX_RAIL_AGENTS_ROWS}-row box that scrolls inside itself, one line each, « Appels » in sight at 568 px`);

  // ── 3d. Dots: a shape per state + the word ─────────────────────────────────
  const shapes = VOX_RAIL_STATES.map((s) => dotShape(SECTION, s));
  assert.equal(new Set(shapes).size, VOX_RAIL_STATES.length, `every state its own non-colour shape: ${shapes.join(", ")}`);
  for (const l of VOX_LOCALES) {
    const t = voxMessages(l).Vox;
    const fiveProps = props(l, FIVE_LONG());
    const five = fiveProps.agents;
    assert.equal(five[4].state, "check", "an unknown server state → « À vérifier »");
    const html = shellHtml(l, fiveProps, { section: "calls", agentId: null, icons: false });
    for (const a of five) {
      assert.ok(
        html.includes(`<span class="vx-app__dot" data-state="${a.state}" aria-hidden="true"></span></span></span><span class="vx-app__name">${esc(a.name)}</span><span class="vx-sr" data-agent-state="${a.state}">, ${esc(t.account.shell.statePrefix)} ${esc(a.stateLabel)}</span>`),
        `${l}: ${a.state}: a hidden shape + the word for screen readers`,
      );
    }
  }
  ok("(d) each dot: its own shape (round / diamond, ring, dashed, dotted, filled / hollow) + the state word");

  // ── 3e. PM (1): one title per page inside the shell ────────────────────────
  for (const l of VOX_LOCALES) {
    const t = voxT(l);
    assert.equal(voxAccountHeadLabel(t, false), t("account.rail"), `${l}: off, the label as before`);
    assert.equal(voxAccountHeadLabel(t, VOX_APP_SHELL_SERVED), undefined, `${l}: served ON: no « Votre compte » label (one title per page)`);
    assert.equal(voxAccountHeadLabel(t, true), undefined, `${l}: on, no label`);
    const off = renderToStaticMarkup(h(PageHead, { label: voxAccountHeadLabel(t, false), title: "Mes agents", lede: "L" }));
    const on = renderToStaticMarkup(h(PageHead, { label: voxAccountHeadLabel(t, true), title: "Mes agents", lede: "L" }));
    assert.match(off, new RegExp(`<p class="vx-sec__n">${esc(t("account.rail"))}</p><h1`), `${l}: off, « ${t("account.rail")} » above the h1`);
    assert.doesNotMatch(on, /vx-sec__n/, `${l}: on, no label`);
    assert.equal(count(on, /<h1\b/g), 1, `${l}: on, the one title`);
    assert.equal(on, off.replace(/<p class="vx-sec__n">[^<]*<\/p>/, ""), `${l}: on = off minus the label, nothing else`);
    // The page files call the helper with the switch's value: off keeps the label, the served (ON) page has none.
    const page = wrap(l, await renderAgentsPage(l, deps(pageOf(AGENTS())), false));
    assert.ok(page.includes(`<p class="vx-sec__n">${esc(t("account.rail"))}</p>`), `${l}: « Mes agents » off keeps its label`);
    const served = wrap(l, await renderAgentsPage(l, deps(pageOf(AGENTS()))));
    assert.ok(!served.includes(`<p class="vx-sec__n">${esc(t("account.rail"))}</p>`), `${l}: « Mes agents » as served (ON) has no label`);
  }
  for (const f of ["render.tsx", "_calls/render.tsx", "billing-render.tsx", "settings-render.tsx"]) {
    const src = code(`app/vox-site/[locale]/compte/${f}`);
    assert.doesNotMatch(src, /<PageHead label=\{[^}]*"account\.rail"/, `${f}: every PageHead label goes through voxAccountHeadLabel`);
    assert.match(src, /<PageHead label=\{voxAccountHeadLabel\(/, `${f}: uses the helper`);
  }
  ok("(1) inside the shell, no « Votre compte » label: one title per page; off unchanged");

  // ── 3f. PM (4): ONE connectors-page read per request (layout + page) ─────────
  const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", path.join(__dirname, "lib", "vox-request-once-child.ts")], { cwd: ROOT, encoding: "utf8" });
  assert.equal(child.status, 0, `the React server render ran: ${child.stderr}`);
  const reads = JSON.parse(child.stdout) as { oneRequest: number; twoRequests: number; plainOneRequest: number };
  assert.equal(reads.oneRequest, 1, "layout + page in ONE request → ONE read");
  assert.equal(reads.twoRequests, 2, "a second request reads again (per request, never across)");
  assert.equal(reads.plainOneRequest, 2, "presence control: without cache() the same pair reads twice");
  const plainLoad = async () => null;
  assert.equal(voxLoadPage(true, plainLoad), loadConnectorsPageOnce, "on: the memoized reader");
  assert.equal(voxLoadPage(false, plainLoad), plainLoad, "off: the plain reader, exactly as before");
  assert.match(code("app/vox-site/[locale]/compte/account-source.ts"), /loadPage: voxLoadPage\(VOX_APP_SHELL_SERVED, \(id\) => loadConnectorsPage\(id\)\)/, "the real deps choose by the switch");
  assert.match(code("app/vox-site/[locale]/compte/page-once.ts"), /cache\(read\)/, "React's cache()");
  assert.match(layoutSrc, /loadVoxShellRail\(locale, defaultVoxAccountDeps, defaultVoxBillingDeps\)/, "the layout reads through the same deps as the pages");
  assert.match(code("app/vox-site/[locale]/compte/shell-actions.ts"), /loadVoxShellRail\(l, defaultVoxAccountDeps, defaultVoxBillingDeps\)/, "the rail's re-read: the layout's same reads and deps");
  assert.match(code("app/vox-site/[locale]/compte/agents/page.tsx"), /defaultVoxAccountDeps\(\)/, "« Mes agents » too");
  ok(`(4) layout + page: ${reads.oneRequest} read per request with cache() (${reads.plainOneRequest} without); off keeps the plain reader`);

  // ── 4. Mutants ─────────────────────────────────────────────────────────────
  const red = (what: string, problems: string[], expect: RegExp) => {
    assert.ok(problems.length > 0, `mutant « ${what} » must be red`);
    assert.match(problems.join("\n"), expect, `mutant « ${what} »: the right problem`);
    console.log(`  ✓ mutant red: ${what}`);
  };
  const base = props("fr");
  const twice = { ...base, destinations: [...base.destinations, base.destinations[1]] };
  red("two aria-current", shellProblems(shellHtml("fr", twice, { section: "calls", agentId: null, icons: false }), true), /2 aria-current/);
  const good = shellHtml("fr", base, { section: "calls", agentId: null, icons: false });
  assert.deepEqual(shellProblems(good, true), [], "control: the real shell is green");
  red("the nav unlabelled", shellProblems(good.replace(/(<nav class="vx-app__nav") aria-label="[^"]+"/, "$1"), true), /without aria-label/);
  red("a second nav", shellProblems(good.replace("</dialog>", '<nav aria-label="x"></nav></dialog>'), true), /2 <nav>/);
  red("the main without the skip target", shellProblems(good.replace('<main id="vx-main"', "<main"), true), /#vx-main/);
  red("Documentation current", shellProblems(good.replace(/(data-docs="true"><a) /, '$1 aria-current="page" ').replace(/(data-section="calls"><a class="vx-app__item") aria-current="page"/, "$1"), true), /Documentation/);
  const collapsed = shellHtml("fr", base, { section: "calls", agentId: null, icons: true });
  const rail = collapsed.slice(collapsed.indexOf("<aside"), collapsed.indexOf("</aside>"));
  red("a collapsed mark without its tooltip", collapsedProblems(rail.replace(/<span class="vx-app__label" aria-hidden="true">[^<]+<\/span>/, "")), /tooltip/);
  red("the tooltip CSS on hover only", tooltipCssProblems(SECTION.replace(":is(:hover, :focus-visible) .vx-app__label,", ":hover .vx-app__label,")), /no collapsed tooltip rule/);
  red("no short-screen scroll", shortHeightProblems(SECTION.replace(/(@media \(min-width: 56\.25rem\) and \(max-height: 35\.99rem\) \{\s*\.vx-app\[data-rail\] \.vx-app__rail \{)\s*overflow-y: auto;/, "$1")), /short screen/);
  red("the collapsed rail unscrollable at any height", shortHeightProblems(SECTION.replace(TALL, "(min-width: 56.25rem)")), /tall-screen rule|outside the tall/);
  red("an unbounded agents sub-list", boundedScrollProblems(SECTION.replace(/max-block-size: min\([^;]*;/, "")), /no bounded height/);
  red("an agents sub-list that does not scroll", boundedScrollProblems(SECTION.replace(/(\.vx-app \.vx-app__sub \{[^}]*?)overflow-y: auto;/, "$1")), /does not scroll/);
  red("the rail's main items scrolling instead", boundedScrollProblems(SECTION.replace(".vx-app__list {\n    display: grid;", ".vx-app__list {\n    overflow-y: auto;\n    display: grid;")), /\.vx-app__list scrolls/);
  red("a collapsed icon without its label", collapsedProblems(rail.replace(/<span class="vx-app__label">[^<]+<\/span>/, "")), /accessible name/);
  assert.ok(clips(decls(SECTION.replace(".vx-app__plan {\n    margin: 0;", ".vx-app__plan {\n    margin: 0;\n    white-space: nowrap;"), ".vx-app__plan")), "mutant red: a clipping plan line is seen");
  // unreachable drawn like online with only another colour (round, ringed, filled): colour alone → red.
  const sameShape = SECTION.replace(/(\.vx-app__dot\[data-state="unreachable"\] \{)[^}]*\}/, "$1 background: var(--vx-danger); box-shadow: var(--vx-ring-mark) var(--vx-on-signal); }");
  assert.notEqual(sameShape, SECTION);
  assert.ok(new Set(VOX_RAIL_STATES.map((s) => dotShape(sameShape, s))).size < VOX_RAIL_STATES.length, "mutant red: online and unreachable differing by colour only is seen");
  console.log("  ✓ mutants red: clipping plan line, shared dot shape");
  // The trial line: a nowrap / ellipsis / hidden-overflow mutant each red; the real rule green.
  for (const bad of ["white-space: nowrap;", "text-overflow: ellipsis;", "overflow: hidden;"]) {
    const css = SECTION.replace(".vx-app__plan {\n    margin: 0;", `.vx-app__plan {\n    margin: 0;\n    ${bad}`);
    assert.notEqual(css, SECTION);
    assert.ok(clips(decls(css, ".vx-app__plan")), `mutant red: the trial line with ${bad}`);
  }
  console.log("  ✓ mutants red: trial line nowrap / ellipsis / hidden overflow");

  console.log("vox-app-shell: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
