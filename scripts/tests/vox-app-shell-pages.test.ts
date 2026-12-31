// #725 follow-up: the /compte pages' CONTENT inside the left-rail app shell
// (VOX_APP_SHELL_SERVED, lib/vox-app-shell-switch.ts, off).
//   1. per page (Mes agents, an agent page, the new-agent wizard, Appels, one
//      call, Facturation, Paramètres) and per locale:
//      on  → no AccountNav tabs, no « Votre compte » label, exactly ONE h1,
//            and the page is the off page minus those two pieces only;
//      off → today's markup: a structural snapshot (tags, classes, attribute
//            names; no text, no values) recorded before this change;
//   2. vox.css « [space: account-content] »: the LAST section, every selector
//      starts at the shell's main (.vx-app__main: off, nothing matches), only
//      tokens (no colour literal, no px), no transition / animation;
//   3. mutants: a planted raw hex, a px length, an unscoped selector, a page
//      that keeps its tabs on, a second h1, a changed off tree → RED.
// Mock data only (example.test, +33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-app-shell-pages.test.ts
// Print the off snapshots (after a deliberate markup change): VOX_PAGES_PRINT=1 npx tsx …
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import type { VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import { renderCallPage, renderCallsPage } from "../../app/vox-site/[locale]/compte/_calls/render";
import type { VoxCallsDeps } from "../../app/vox-site/[locale]/compte/_calls/source";
import { renderAgentPage, renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { renderSettingsPage } from "../../app/vox-site/[locale]/compte/settings-render";
import type { VoxSettingsDeps } from "../../app/vox-site/[locale]/compte/settings-source";
import { VOX_APP_SHELL_SERVED } from "../../lib/vox-app-shell-switch";
import type { VoxBillingAccount } from "../../components/vox/billing";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxPricing } from "../../components/vox/pricing";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { CallDetailResponse, CallListItem, CallListResponse } from "../../lib/calls/contract";
import { defaultConnectorLimits } from "../../lib/connectors/limits";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale), timeZone: "Europe/Paris" }, h(ToastProvider, null, node))));
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length;
const ok = (m: string) => console.log(`  ✓ ${m}`);

// ── mock data ────────────────────────────────────────────────────────────────
const NOW = new Date("2026-12-15T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ID = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
function conn(i: number, over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: ID(i),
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
const AGENTS = () => [conn(1), conn(2, { name: "faq-mock", numberE164: "+33100000001", state: "unreachable" }), conn(3, { name: "sans-numero", numberE164: null })];
const PAGE = (): ConnectorsPageView =>
  ({ connectors: AGENTS(), limits: { max: 5, used: 3, inTrial: false }, canAdd: { ok: true, price: { monthly: 23, currency: "EUR" } }, legacyConversion: { willConvert: false, numberE164: null } }) as ConnectorsPageView;
const ENV = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry" };
const accountDeps = (): VoxAccountDeps => ({ userId: async () => "user-mock", isAdmin: async () => false, loadPage: async () => PAGE(), loadVoiceChoice: async () => null, env: ENV });

const LIST_ITEM: CallListItem = {
  id: ID(90),
  createdAt: "2026-11-24T13:32:07.000Z",
  fromNumber: "+33100000009",
  toNumber: "+33100000000",
  contactName: null,
  outcome: "conversation",
  durationSeconds: 108,
  hasTranscript: true,
  hasSummary: false,
  direction: "ltr",
  responseSummary: { mode: "lead", totalTurns: 7, measuredReplyTurns: 5, p50ReplyMs: 1361, maxReplyMs: 2501, agentFailedTurns: 0, unmeasuredReplyTurns: 0, turnsWithoutAgent: 0 },
} as CallListItem;
const LIST: CallListResponse = {
  items: [LIST_ITEM],
  nextCursor: null,
  period: { since: "2026-10-31T00:00:00.000Z", until: "2026-11-30T00:00:00.000Z" },
  figures: { callsReceived: 1, booked: 0, transferred: 0 },
  accountLanguage: "fr",
} as CallListResponse;
const DETAIL = {
  id: ID(91),
  createdAt: "2026-11-24T13:32:07.000Z",
  fromNumber: "+33100000009",
  toNumber: "+33100000000",
  contactName: null,
  outcome: "conversation",
  durationSeconds: 108,
  hasTranscript: true,
  hasSummary: true,
  direction: "ltr",
  summary: "Mock summary.",
  transcript: [
    { role: "caller", text: "Bonjour, ma commande est-elle partie ?" },
    { role: "agent", text: "Oui, elle est partie hier." },
  ],
  transcriptRaw: null,
  actions: [],
  responseTimes: null,
} as unknown as CallDetailResponse;
const callsDeps = (): VoxCallsDeps => ({
  userId: async () => "user-mock",
  isAdmin: async () => false,
  loadPage: async () => PAGE(),
  env: { CLIENT_AGENT: "all" },
  listCalls: async () => LIST,
  getCall: async () => DETAIL,
});

const PAID: VoxBillingAccount = { subscriptionStatus: "active", trialEndsAt: null, paidUntil: "2027-01-02T10:00:00.000Z", role: "user", site: "vox" };
const billingDeps = (): VoxBillingDeps => ({
  // Main's digest predates « Bientôt » on the extra agent (B1): rendered as the day it can be bought, the page is
  // still main's. The tag itself: vox-billing.test.ts.
  extraOrderable: true,
  userId: async () => "user-mock",
  isAdmin: async () => false,
  loadPage: async () => PAGE(),
  env: ENV,
  loadAccount: async () => PAID,
  trialSecondsUsed: async () => 0,
  loadPayments: async () => [],
  loadConnectorRows: async () => AGENTS().map((c, i) => ({ id: c.id, createdAt: new Date(NOW.getTime() - (100 - i) * DAY) })),
  loadPricing: async () => voxPricing({ catalogue: defaultProductCatalogue() })!,
  loadConnectorLimits: async () => defaultConnectorLimits(),
  loadUsage: async () => null,
  supportEmail: null,
  supportUrl: null,
  now: () => NOW,
});
const settingsDeps = (): VoxSettingsDeps => ({ userId: async () => "user-mock", loadProfile: async () => ({ email: "owner@example.test", displayName: "", hasPassword: true }) });

/** Every page, rendered with the switch as given (undefined = the code switch, as the routes call them). */
const PAGES: Record<string, (l: VoxLocale, shell?: boolean) => Promise<ReactNode>> = {
  agents: (l, shell) => renderAgentsPage(l, accountDeps(), shell),
  agent: (l, shell) => renderAgentPage(l, ID(1), accountDeps(), shell),
  wizard: (l, shell) => renderWizardPage(l, accountDeps(), null, shell),
  calls: (l, shell) => renderCallsPage(l, {}, callsDeps(), NOW, shell),
  call: (l, shell) => renderCallPage(l, ID(91), callsDeps(), NOW, shell),
  billing: (l, shell) => renderBillingPage(l, billingDeps(), shell),
  settings: (l, shell) => renderSettingsPage(l, settingsDeps(), shell),
};

/** The pages that carry the AccountNav tabs today (the agent page and the wizard never did). */
const WITH_TABS = new Set(["agents", "calls", "call", "billing", "settings"]);

// ── the structural snapshot ──────────────────────────────────────────────────
/** The markup's structure: each tag with its class and its attribute NAMES (sorted); no text, no other value. */
export function structure(html: string): string {
  const out: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
    if (m[1]) {
      out.push(`</${m[2]}>`);
      continue;
    }
    const attrs = [...m[3].matchAll(/\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:="([^"]*)")?/g)];
    const cls = attrs.find((a) => a[1] === "class")?.[2];
    const names = attrs.map((a) => a[1]).filter((n) => n !== "class").sort();
    out.push(`<${m[2]}${cls ? `.${cls.trim().split(/\s+/).join(".")}` : ""}${names.length ? `[${names.join(",")}]` : ""}>`);
  }
  return out.join("");
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/**
 * The off pages' structure digests: main's own render (origin/main 09d8e32b,
 * with #732's sample address in the editor and the wizard; no shell code) with
 * the mock data above. Off must stay exactly this. Re-record only from main's
 * tree, never from this branch's own render. EXCEPTION, VP 16/12: the agent page's digest is re-recorded once
 * for the ONE voice module (« Voix et style » = VoxVoiceSection, one save bar under it, no header mic): a
 * deliberate structure change of that page only; every other page's digest is main's.
 * 23/12: that page again, « Enregistrer » carries aria-disabled instead of disabled (it keeps the focus).
 * 23/12: the wizard, once: the question « Quel agent Tamara doit-elle interroger ? » (the demo chosen) replaces
 * the address field and its sample row: a deliberate structure change of that page only.
 * 25/12: the wizard again, one line above the steps: the offer to continue the unfinished agent (data-unfinished).
 * 25/12: the agent's page, its closed « Quitter sans enregistrer ? » window (data-leave-guard).
 * 25/12: the wizard, the same closed window (data-leave-guard).
 */
// 25/12: agent re-recorded (the pages compared: three empty role="status" lines only, the answers beside the switch, the secret and the delete).
// 25/12: the wizard re-recorded (the pages compared: with the demo chosen, its two code blocks are gone, and React's generated ids; nothing else).
// 25/12: one call re-recorded (its summary and transcript now come before the response times; calls-outcome-lines proves the same text, moved).
// 31/12: agent and wizard re-recorded (the switch's « Activé » is gone, its label says it; the first step's card has data-title-said).
const OFF_SNAPSHOT: Record<string, string> = {
  "fr:agents": "fce6b57c72e5deb8",
  "fr:agent": "e2934338b80452d2",
  "fr:wizard": "c358a59401172588",
  "fr:calls": "f75707d13ab3894a",
  "fr:call": "5c7dee4409b2e3f5",
  "fr:billing": "b04c6d2bf461e6fb",
  "fr:settings": "a4126a8f482b5cf1",
  "en:agents": "fce6b57c72e5deb8",
  "en:agent": "e2934338b80452d2",
  "en:wizard": "c358a59401172588",
  "en:calls": "f75707d13ab3894a",
  "en:call": "5c7dee4409b2e3f5",
  "en:billing": "b04c6d2bf461e6fb",
  "en:settings": "88df6458acdfe918",
};

/** The two pieces the shell removes: the tabs (AccountNav) and the « Votre compte » rail label. */
function withoutShellPieces(html: string): string {
  return html.replace(/<nav class="vx-wrap vx-accnav"[\s\S]*?<\/nav>/, "").replace(/<p class="vx-sec__n">[^<]*<\/p>/, "");
}

/** The on page's invariants (the mutants below turn each red). */
function onProblems(html: string): string[] {
  const out: string[] = [];
  if (/vx-accnav|data-section="/.test(html)) out.push("the AccountNav tabs render");
  if (/class="vx-sec__n"/.test(html)) out.push("a PageHead rail label renders");
  const h1 = count(html, /<h1[\s>]/g);
  if (h1 !== 1) out.push(`${h1} h1`);
  return out;
}

// ── vox.css ───────────────────────────────────────────────────────────────────
const CSS_PATH = "app/vox-site/vox.css";
const MARKER = "[space: account-content]";
const SHELL_MARKER = "#725: the signed-in app shell";

/** The wrappers that may be containers: each holds NO InfoTip (checked on the render below). */
export const CONTAINER_ALLOWED = [".vx-app__main .vx-calls__figure"];

/** The section's problems: position, scope, tokens only, no motion. */
export function sectionProblems(css: string): string[] {
  const out: string[] = [];
  const at = css.indexOf(MARKER);
  if (at < 0) return ["no « [space: account-content] » section"];
  if (css.indexOf(MARKER, at + 1) >= 0) out.push("two account-content sections");
  if (css.indexOf(SHELL_MARKER) > at) out.push("the shell's section comes after the account-content section");
  if (/\[space:\s*(account|public|kit)\]/.test(css.slice(at + MARKER.length))) out.push("another section after account-content (it must be the last)");
  const body = css.slice(at).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[^\n]*\*\//, "");
  if (/#[0-9a-fA-F]{3,8}\b/.test(body)) out.push("a raw hex colour");
  if (/\b(rgba?|hsla?|oklch|oklab|lab|lch|hwb|color-mix)\(/.test(body)) out.push("a raw colour function");
  // The one px allowed: the visually-hidden idiom (the kit's .vx-sr), a 1px box.
  if (/\d(\.\d+)?px\b/.test(body.replace(/\b(width|height):\s*1px;/g, ""))) out.push("a px length (use the spacing tokens)");
  if (/\b(transition|animation)\s*:/.test(body)) out.push("motion (the shell has none)");
  // The kit's ONE viewport breakpoint (vox-kit); container queries only by name, on an allow-listed container.
  for (const m of body.matchAll(/@media\s*([^{]*)\{/g)) if (m[1].replace(/\s+/g, "") !== "(min-width:56.25rem)") out.push(`a viewport breakpoint: ${m[1].trim()}`);
  for (const m of body.matchAll(/@container\s*([^{]*)\{/g)) if (!/^vx-calls\s*\(/.test(m[1].trim())) out.push(`an unnamed container query: ${m[1].trim()}`);
  // A container is the containing block of its position: fixed descendants (the InfoTip note, placed from the
  // viewport): containers only on the InfoTip-free wrappers of CONTAINER_ALLOWED.
  for (const m of body.matchAll(/(^|[{}])\s*([^{}@;]+?)\s*\{([^{}]*)\}/g)) {
    if (!/(^|;)\s*(container|container-type)\s*:/.test(m[3])) continue;
    for (const sel of m[2].split(",").map((x) => x.trim())) if (!CONTAINER_ALLOWED.includes(sel)) out.push(`a container on ${sel}`);
  }
  // Every style rule's selectors (inside @layer / @media) start at the shell's main.
  for (const m of body.matchAll(/(^|[{}])\s*([^{}@;]+?)\s*\{/g)) {
    const sel = m[2].trim();
    if (!sel) continue;
    for (const s of sel.split(",").map((x) => x.trim())) {
      if (s !== ".vx-app__main" && !s.startsWith(".vx-app__main ")) out.push(`unscoped selector: ${s}`);
    }
  }
  for (const m of body.matchAll(/:\s*([^;{}]+);/g)) {
    const v = m[1];
    if (/\b(black|white|red|blue|green|yellow|gray|grey|orange|purple|pink)\b/.test(v)) out.push(`a named colour: ${v}`);
  }
  return out;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.equal(VOX_APP_SHELL_SERVED, true, "the switch is served ON (PR 2 of #725); the OFF renders below pass shell=false explicitly");

  if (process.env.VOX_PAGES_PRINT === "1") {
    for (const l of VOX_LOCALES) for (const [name, render] of Object.entries(PAGES)) console.log(`  "${l}:${name}": "${digest(structure(wrap(l, await render(l, false))))}",`);
    return;
  }
  // The full off markup, byte for byte, into a directory (a before / after diff outside the repo).
  if (process.env.VOX_PAGES_DUMP) {
    for (const l of VOX_LOCALES) for (const [name, render] of Object.entries(PAGES)) writeFileSync(path.join(process.env.VOX_PAGES_DUMP, `${l}-${name}.html`), wrap(l, await render(l)));
    return;
  }

  // ── 1. per page: on = no tabs, one h1, the off page minus the two pieces; off = the snapshot ──
  for (const l of VOX_LOCALES) {
    for (const [name, render] of Object.entries(PAGES)) {
      const route = wrap(l, await render(l));
      const off = wrap(l, await render(l, false));
      const on = wrap(l, await render(l, true));
      assert.equal(route, on, `${l} ${name}: the routes' call (the code switch, served ON) is the on page`);
      assert.equal(digest(structure(off)), OFF_SNAPSHOT[`${l}:${name}`], `${l} ${name}: off = today's structure`);
      // Presence controls: off really has the tabs (the pages that had them) and the label.
      if (WITH_TABS.has(name)) assert.match(off, /<nav class="vx-wrap vx-accnav"/, `${l} ${name}: control: the tabs render off`);
      else assert.doesNotMatch(off, /vx-accnav/, `${l} ${name}: no tabs off either (as today)`);
      assert.match(off, /<p class="vx-sec__n">/, `${l} ${name}: control: the label renders off`);
      assert.deepEqual(onProblems(on), [], `${l} ${name}: on`);
      assert.equal(on, withoutShellPieces(off), `${l} ${name}: on = the off page minus the tabs and the label, nothing else`);
    }
  }
  ok("7 pages × locales: on = no tabs, no label, one h1; off = today's structure (snapshot)");

  // ── 2. the CSS section ──────────────────────────────────────────────────────
  const css = readFileSync(path.join(ROOT, CSS_PATH), "utf8");
  assert.deepEqual(sectionProblems(css), [], "the account-content section");
  const section = css.slice(css.indexOf(MARKER));
  assert.match(section, /\.vx-app__main \.vx-wrap \{[^}]*max-width:\s*calc\(72rem/, "the readable max width (the sketch's 72rem)");
  assert.match(section, /\.vx-app__main \.vx-calls__figure \{\s*container: vx-calls \/ inline-size;\s*\}/, "the calls figure is the one container");
  assert.doesNotMatch(section.replace(/\/\*[\s\S]*?\*\//g, ""), /\.vx-app__main\s*\{/, "no rule on the main itself");
  assert.match(section, /\.vx-app__main \.vx-agents \{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, max\(20rem/, "the agent grid: fluid, one or two per row");
  assert.match(section, /@container vx-calls \(max-width: 41\.999rem\) \{\s*\.vx-app__main \.vx-log thead \{/, "the calls tables stack in a narrow figure");
  assert.match(section, /\.vx-app__main \.vx-agent-head \{\s*display: flex;\s*flex-wrap: wrap;/, "the agent header wraps by width");
  // Each allowed container holds no InfoTip, on the rendered pages (on); the sensor sees the wizard's « i ».
  for (const l of VOX_LOCALES) {
    for (const name of ["calls", "call"]) {
      const html = wrap(l, await PAGES[name](l, true));
      const figures = [...html.matchAll(/<figure class="vx-acct-fig vx-calls__figure">[\s\S]*?<\/figure>/g)].map((m) => m[0]);
      if (name === "calls") assert.ok(figures.length > 0, `${l} ${name}: the calls figure renders (control)`);
      for (const f of figures) assert.doesNotMatch(f, /vx-infotip/, `${l} ${name}: no InfoTip inside the container`);
    }
    assert.match(wrap(l, await PAGES.wizard(l, true)), /class="vx-infotip/, `${l}: control: the InfoTip sensor sees the wizard's tips`);
  }
  // Both figures (the list's and a call's turns) are built in CallViews.tsx, which renders no InfoTip at all.
  assert.doesNotMatch(readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/_calls/CallViews.tsx"), "utf8").replace(/\/\/.*$/gm, ""), /InfoTip/, "the calls views render no InfoTip");
  ok("vox.css « [space: account-content] »: last, scoped to .vx-app__main, tokens only, no motion, one viewport breakpoint, one container (InfoTip-free)");

  // ── 3. mutants ──────────────────────────────────────────────────────────────
  const plant = (decl: string) => css.replace(/(\.vx-app__main \.vx-wrap \{)/, `$1\n    ${decl}`);
  assert.ok(sectionProblems(plant("color: #1a2b3c;")).includes("a raw hex colour"), "mutant: a planted raw hex → RED");
  assert.ok(sectionProblems(plant("background: rgb(0 0 0);")).includes("a raw colour function"), "mutant: rgb() → RED");
  assert.ok(sectionProblems(plant("padding: 13px;")).includes("a px length (use the spacing tokens)"), "mutant: px → RED");
  assert.ok(sectionProblems(plant("transition: none;")).includes("motion (the shell has none)"), "mutant: motion → RED");
  assert.ok(sectionProblems(`${css}\n.vx-wrap { margin: 0; }\n`).some((p) => p.startsWith("unscoped selector")), "mutant: an unscoped selector → RED");
  assert.ok(sectionProblems(`${css}\n@media (min-width: 75rem) { .vx-app__main .vx-wrap { margin: 0; } }\n`).some((p) => p.startsWith("a viewport breakpoint")), "mutant: a second viewport breakpoint → RED");
  assert.ok(sectionProblems(`${css}\n.vx-app__main {\n  container: vx-content / inline-size;\n}\n`).includes("a container on .vx-app__main"), "mutant: a container back on .vx-app__main → RED");
  assert.ok(sectionProblems(`${css}\n.vx-app__main .vx-agent-head { container-type: inline-size; }\n`).includes("a container on .vx-app__main .vx-agent-head"), "mutant: a container on the agent header (holds the mic « i ») → RED");
  assert.ok(sectionProblems(`${css}\n@container (min-width: 40rem) { .vx-app__main .vx-wrap { margin: 0; } }\n`).some((p) => p.startsWith("an unnamed container query")), "mutant: an unnamed container query → RED");
  assert.ok(sectionProblems(`${css}\n/* [space: public] */\n`).includes("another section after account-content (it must be the last)"), "mutant: a section after → RED");
  const onAgents = wrap("fr", await renderAgentsPage("fr", accountDeps(), true));
  const offAgents = wrap("fr", await renderAgentsPage("fr", accountDeps(), false));
  assert.ok(onProblems(offAgents).includes("the AccountNav tabs render"), "mutant: tabs kept on → RED");
  assert.ok(onProblems(onAgents.replace("</h1>", "</h1><h1>x</h1>")).includes("2 h1"), "mutant: a second h1 → RED");
  assert.ok(onProblems(onAgents.replace(/<h1[^>]*>[\s\S]*?<\/h1>/, "")).includes("0 h1"), "mutant: no h1 → RED");
  assert.notEqual(digest(structure(offAgents.replace('class="vx-wrap vx-account__wrap"', 'class="vx-wrap"'))), OFF_SNAPSHOT["fr:agents"], "mutant: a changed off class → RED");
  assert.notEqual(digest(structure(offAgents.replace("<div", "<section"))), OFF_SNAPSHOT["fr:agents"], "mutant: a changed off tag → RED");
  assert.equal(digest(structure(offAgents.replace(/>([^<]+)</, ">changed copy<"))), OFF_SNAPSHOT["fr:agents"], "control: text alone is not structure");
  ok("mutants: hex, rgb(), px, motion, unscoped selector, a container on the main / the agent header, a later section, tabs on, 0 / 2 h1, changed off tree → RED");

  console.log("vox-app-shell-pages: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
