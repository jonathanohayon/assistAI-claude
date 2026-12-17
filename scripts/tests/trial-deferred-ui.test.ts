// VP 17/12: the DEFERRED trial on the owner's and the admin's pages (the trial
// could not start; an admin starts it with the fresh trial, which sends no e-mail).
//   1. the strings, verbatim (reception fr / en / he, vox fr / en);
//   2. reception's gate: the deferred variant = heading + body + the support
//      link when set; without a contact, the sentence without its contact
//      clause; no plan cards, no pay button, no checkout line; the trial /
//      subscription variants unchanged;
//   3. vox: the agents page, the wizard (start + limit page) and the billing
//      page show the deferred line in place of the paused / reused lines (one
//      line, never two), in both contact states, fr / en;
//   4. THE CAUSE never reaches the owner: a source check (no owner component,
//      no owner client file takes or names a cause; the layout hands the gate
//      a boolean) and a render check (a deferred account's HTML holds neither
//      « key_missing » nor « lookup_failed » nor the admin's French cause);
//      each with a planted presence control;
//   5. admin: « Essai différé : <cause> » for both causes, absent when not deferred.
// Mock data only (+33 1 00 00 00 0x, a 1555… support number), no DB, no network.
// Run with:  npx tsx scripts/tests/trial-deferred-ui.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { billingPlanCards } from "../../app/[locale]/dashboard/billing/plan-cards";
import { gateDeferredBodyKey, TrialExpiredGate } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import { NumberStandingBlock, TRIAL_DEFERRED_CAUSE_TEXT, trialDeferredLine } from "../../app/admin/users/[userId]/NumberStandingBlock";
import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import type { VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import { renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import type { VoxBillingAccount } from "../../components/vox/billing";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxPricing } from "../../components/vox/pricing";
import { ToastProvider } from "../../components/vox/Toast";
import { voxTrialDeferred } from "../../components/vox/trial-deferred";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { NumberStandingView } from "../../lib/admin/number-standing-view";
import { defaultConnectorLimits } from "../../lib/connectors/limits";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { DEFAULT_PLAN_PRICING } from "../../lib/plan-pricing";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { supportWhatsappUrl } from "../../lib/support-contact";
import type { TrialDeferredCause } from "../../lib/trial-history";
import { setRequestHeaders } from "./lib/site-render-harness";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/[  ]/g, " ")
    .replace(/\s+/g, " ");
const count = (s: string, needle: string) => s.split(needle).length - 1;

// A mock support number (never a real one).
const MOCK_PHONE = "15550000000";
const CAUSES: readonly TrialDeferredCause[] = ["key_missing", "lookup_failed"];

// ── 1. The strings, verbatim ─────────────────────────────────────────────────
const RECEPTION = {
  fr: ["Votre essai n'a pas encore pu démarrer.", "Notre équipe s'en occupe : contactez-nous si vous êtes pressé.", "Notre équipe s'en occupe."],
  en: ["Your trial couldn't start yet.", "Our team is on it: contact us if you're in a hurry.", "Our team is on it."],
  he: ["תקופת הניסיון שלכם עדיין לא התחילה.", "הצוות שלנו מטפל בזה: צרו איתנו קשר אם זה דחוף.", "הצוות שלנו מטפל בזה."],
} as const;
const VOX = {
  fr: ["Votre essai n'a pas encore pu démarrer. Notre équipe s'en occupe : contactez-nous si vous êtes pressé.", "Votre essai n'a pas encore pu démarrer. Notre équipe s'en occupe.", "contactez-nous"],
  en: ["Your trial couldn't start yet. Our team is on it: contact us if you're in a hurry.", "Your trial couldn't start yet. Our team is on it.", "contact us"],
} as const;
const CONTACT_CLAUSE = /contactez|contact us|צרו איתנו קשר/i;
const RECEPTION_LOCALES = ["fr", "en", "he"] as const;
type RL = (typeof RECEPTION_LOCALES)[number];
const messages = (l: RL) => JSON.parse(read(`messages/${l}.json`));

for (const l of RECEPTION_LOCALES) {
  const m = messages(l).DashboardBilling;
  assert.deepEqual([m.gateDeferredHeading, m.gateDeferredBody, m.gateDeferredBodyNoContact], [...RECEPTION[l]], `${l}: reception strings verbatim`);
  assert.doesNotMatch(m.gateDeferredBodyNoContact, CONTACT_CLAUSE, `${l}: no contact clause without a contact`);
  assert.match(m.gateDeferredBody, CONTACT_CLAUSE, `presence ${l}: the contact clause IS in the contact body`);
}
for (const l of VOX_LOCALES) {
  const D = VOX_MESSAGES[l].Vox.account.trialDeferred;
  assert.equal(D.line.replace(/<\/?contact>/g, ""), VOX[l][0], `${l}: vox line verbatim (tags aside)`);
  assert.ok(D.line.includes(`<contact>${VOX[l][2]}</contact>`), `${l}: the link is « ${VOX[l][2]} »`);
  assert.equal(D.lineNoContact, VOX[l][1], `${l}: vox no-contact line verbatim`);
  assert.doesNotMatch(D.lineNoContact, CONTACT_CLAUSE, `${l}: vox no-contact line asks nothing`);
}
// No e-mail promise, no « already used », no pay push, in any of them.
const FORBIDDEN = /e-?mail|mail|מייל|déjà|already|כבר|pay|pai|abonn|subscri|offre|plan\b|תשלום|מנוי/i;
for (const s of [...Object.values(RECEPTION).flat(), ...Object.values(VOX).flatMap((v) => [v[0], v[1]])]) {
  assert.doesNotMatch(s, FORBIDDEN, `no e-mail / « already used » / pay wording: « ${s} »`);
}
assert.match("Votre essai a déjà été utilisé.", FORBIDDEN, "presence: the forbidden-wording check fires");
console.log("  ✓ strings verbatim (reception fr / en / he, vox fr / en), no contact clause without a contact");

// ── 2. Reception's gate ──────────────────────────────────────────────────────
type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;
type GateProps = Partial<ComponentProps<typeof TrialExpiredGate>>;
const receptionUrl = (l: RL) => supportWhatsappUrl("reception", l, { SUPPORT_WHATSAPP: MOCK_PHONE });
const renderGate = (l: RL, p: GateProps) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: l, messages: messages(l), timeZone: "UTC" } as ProviderProps,
      createElement(TrialExpiredGate, {
        plans: billingPlanCards("premium"),
        paused: true,
        pricing: DEFAULT_PLAN_PRICING,
        planCheckoutOpen: false,
        logoutAction: async () => {},
        supportUrl: receptionUrl(l),
        ...p,
      }),
    ),
  );

assert.equal(gateDeferredBodyKey("https://wa.me/1"), "gateDeferredBody");
assert.equal(gateDeferredBodyKey(null), "gateDeferredBodyNoContact");

for (const l of RECEPTION_LOCALES) {
  const M = messages(l);
  const B = M.DashboardBilling;
  /** The deferred gate: heading + body, the link iff a contact; no plans, no pay, no checkout line, no « ended ». */
  const checkDeferredGate = (html: string, contact: boolean, what: string) => {
    const tx = text(html);
    assert.match(html, /data-gate="deferred"/, `${l} ${what}: the deferred variant`);
    assert.ok(tx.includes(RECEPTION[l][0]), `${l} ${what}: the heading`);
    assert.ok(tx.includes(contact ? RECEPTION[l][1] : RECEPTION[l][2]), `${l} ${what}: the body`);
    if (contact) {
      assert.ok(html.includes(`https://wa.me/${MOCK_PHONE}`) && tx.includes(M.Support.waLabel), `${l} ${what}: the support link`);
    } else {
      assert.doesNotMatch(tx, CONTACT_CLAUSE, `${l} ${what}: no « contactez-nous » without a contact`);
      assert.ok(!html.includes("wa.me"), `${l} ${what}: no link without a contact`);
    }
    for (const k of ["gatePerMonth", "gateSelect", "monthly", "annual", "gatePausedHeading", "gateHeading", "gatePausedSubtitle", "gatePausedSubtitleClosed", "checkoutClosed", "checkoutClosedNoContact"]) {
      assert.ok(!tx.includes(B[k]), `${l} ${what}: no « ${B[k]} » (${k})`);
    }
    assert.doesNotMatch(html, /data-testid="checkout-closed"|create-payment|<iframe/, `${l} ${what}: no checkout`);
    assert.ok(tx.includes(B.gateLogout), `${l} ${what}: the sign-out stays`);
    // VP 17/12: ONE clear state, « not started yet »: no « En pause » / « Expiré » pill.
    for (const k of ["statusPaused", "statusExpired"]) assert.ok(!tx.includes(B[k]), `${l} ${what}: no « ${B[k]} » pill`);
  };
  for (const open of [false, true]) {
    checkDeferredGate(renderGate(l, { trialDeferred: true, planCheckoutOpen: open }), true, `contact, checkout ${open ? "open" : "closed"}`);
    checkDeferredGate(renderGate(l, { trialDeferred: true, planCheckoutOpen: open, supportUrl: null }), false, `no contact, checkout ${open ? "open" : "closed"}`);
    // Trial / subscription unchanged: trialDeferred false = the prop omitted, byte for byte; the
    // subscription gate never takes the deferred variant.
    for (const paused of [false, true]) {
      for (const supportUrl of [receptionUrl(l), null]) {
        const base = renderGate(l, { planCheckoutOpen: open, paused, supportUrl });
        assert.equal(renderGate(l, { planCheckoutOpen: open, paused, supportUrl, trialDeferred: false }), base, `${l}: trial gate unchanged`);
        assert.doesNotMatch(base, /data-gate="deferred"/);
        const sub = renderGate(l, { planCheckoutOpen: open, paused, supportUrl, gateKind: "subscription" });
        assert.equal(renderGate(l, { planCheckoutOpen: open, paused, supportUrl, gateKind: "subscription", trialDeferred: true }), sub, `${l}: subscription gate unchanged`);
        // Presence: the ended trial gate DOES show plan cards, so the « no plans » check can see them.
        assert.throws(() => checkDeferredGate(base, supportUrl !== null, "presence"), assert.AssertionError, `${l}: presence: the trial gate fails the deferred check`);
      }
    }
  }
}
console.log("  ✓ reception gate: deferred variant (fr / en / he, both contact states, no plans); trial / subscription unchanged");

// ── 3. Vox pages ─────────────────────────────────────────────────────────────
const NOW = new Date("2026-12-17T10:00:00.000Z");
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+33100000001",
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
  };
}
const pageOf = (connectors: ConnectorView[]): ConnectorsPageView => ({
  connectors,
  limits: { max: 1, used: connectors.length, inTrial: true },
  canAdd: connectors.length >= 1 ? { ok: false, reason: "trial_limit" } : { ok: true, price: null },
  legacyConversion: { willConvert: false, numberE164: null },
});
const PAUSED: VoxBillingAccount = { subscriptionStatus: "trial_paused", trialEndsAt: NOW.toISOString(), paidUntil: null, role: "user", site: "vox" };
type State = { deferred: TrialDeferredCause | null; reused?: boolean; contact: boolean };
function accountDeps(s: State, connectors: ConnectorView[]): VoxAccountDeps {
  return {
    userId: async () => "user-mock",
    isAdmin: async () => false,
    loadPage: async () => pageOf(connectors),
    loadVoiceChoice: async () => null,
    env: { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry", ...(s.contact ? { SUPPORT_WHATSAPP: MOCK_PHONE } : {}) },
    loadTrialState: async () => ({ paused: true, reused: s.reused === true, deferred: s.deferred ? { cause: s.deferred } : null }),
  };
}
function billingDeps(s: State, connectors: ConnectorView[]): VoxBillingDeps {
  return {
    ...accountDeps(s, connectors),
    loadAccount: async () => PAUSED,
    trialSecondsUsed: async () => 0,
    loadPayments: async () => [],
    loadConnectorRows: async () => connectors.map((c, i) => ({ id: c.id, createdAt: new Date(NOW.getTime() - (10 - i) * 1000) })),
    loadPricing: async () => voxPricing({ catalogue: defaultProductCatalogue() }),
    loadConnectorLimits: async () => defaultConnectorLimits(),
    loadUsage: async () => null,
    loadNumberReleasedAtPause: async () => false,
    supportEmail: null,
    now: () => NOW,
  };
}
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

/** The owner's HTML must never carry the cause: neither its code nor the admin's French. */
const CAUSE_TEXT = [...CAUSES, ...Object.values(TRIAL_DEFERRED_CAUSE_TEXT)];
function checkNoCause(html: string, what: string) {
  for (const c of CAUSE_TEXT) assert.ok(!html.includes(c) && !text(html).includes(c), `${what}: no « ${c} » in the owner's HTML`);
  assert.doesNotMatch(html, /data-cause|data-trial-deferred="(?!true"|")/, `${what}: no cause-bearing attribute`);
}

async function vox() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.equal(voxTrialDeferred({ trialDeferred: { cause: "key_missing" } }), true);
  for (const v of [{ trialDeferred: null }, {}, null, undefined]) assert.equal(voxTrialDeferred(v), false, `${JSON.stringify(v)} → not deferred`);

  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account;
    const [LINE, NO_CONTACT, LINK] = VOX[l];
    /** One deferred line, no reused line, no paused add line; the link iff a contact. */
    const checkDeferred = (html: string, contact: boolean, what: string) => {
      const tx = text(html);
      assert.equal(count(html, "data-trial-deferred"), 1, `${l} ${what}: ONE deferred line`);
      assert.ok(tx.includes(contact ? LINE : NO_CONTACT), `${l} ${what}: the line`);
      if (contact) {
        assert.match(html, new RegExp(`<a [^>]*href="https://wa\\.me/${MOCK_PHONE}[^"]*"[^>]*data-support-wa[^>]*>${LINK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</a>`), `${l} ${what}: « ${LINK} » is the support link`);
      } else {
        assert.doesNotMatch(tx, CONTACT_CLAUSE, `${l} ${what}: no « ${LINK} » without a contact`);
      }
      assert.doesNotMatch(html, /data-trial-reused/, `${l} ${what}: no reused line`);
      assert.ok(!tx.includes(A.trialReused.line), `${l} ${what}: no « already used »`);
      assert.ok(!tx.includes(A.agents.trialPaused), `${l} ${what}: no paused add line`);
      assert.ok(!tx.includes(A.billing.plan.trialOver), `${l} ${what}: no « ${A.billing.plan.trialOver} »`);
      // VP 17/12: a deferred trial pushes no plan: no activation line (« Le paiement en ligne ouvre bientôt… »).
      assert.doesNotMatch(html, /data-activate/, `${l} ${what}: no activation line`);
      assert.ok(!tx.includes(VOX_MESSAGES[l].Vox.activate.text), `${l} ${what}: no « ${VOX_MESSAGES[l].Vox.activate.text} »`);
    };
    for (const contact of [true, false]) {
      for (const cause of CAUSES) {
        for (const reused of [false, true]) {
          const s: State = { deferred: cause, reused, contact };
          const tag = `${cause}${reused ? "+reused" : ""} contact=${contact}`;
          const pages: [string, string][] = [
            ["agents (none)", wrap(l, await renderAgentsPage(l, accountDeps(s, [])))],
            ["agents (one)", wrap(l, await renderAgentsPage(l, accountDeps(s, [conn()])))],
            ["agents (idle)", wrap(l, await renderAgentsPage(l, accountDeps(s, [conn({ numberE164: null, state: "setup_incomplete" as ConnectorView["state"] })])))],
            ["wizard start", wrap(l, await renderWizardPage(l, accountDeps(s, []), null))],
            ["wizard limit", wrap(l, await renderWizardPage(l, accountDeps(s, [conn()]), null))],
            ["billing", wrap(l, await renderBillingPage(l, billingDeps(s, [conn()])))],
          ];
          for (const [what, html] of pages) {
            checkDeferred(html, contact, `${what} ${tag}`);
            checkNoCause(html, `${l} ${what} ${tag}`);
          }
          // The wizard's limit page pushes no plan for a deferred account (its line replaces the paused one).
          assert.doesNotMatch(pages[4][1], /data-add="trial"/, `${l}: no trial add line on the limit page`);
          // An idle card reads « En pause », no « Reprendre » (its number step would only refuse).
          const idle = pages[2][1];
          const card = idle.slice(idle.indexOf('<li class="vx-agent"'), idle.indexOf("</li>", idle.indexOf('<li class="vx-agent"')));
          assert.match(card, /data-pill="paused"/, `${l}: the idle card is paused`);
          assert.doesNotMatch(card, /data-resume/, `${l}: no « Reprendre » on the idle card`);
        }
      }
      // Presence controls: not deferred → the paused / reused line is back, and the check sees it.
      const paused = wrap(l, await renderAgentsPage(l, accountDeps({ deferred: null, contact }, [conn()])));
      assert.ok(text(paused).includes(A.agents.trialPaused), `presence ${l}: a paused account shows the paused add line`);
      assert.throws(() => checkDeferred(paused, contact, "presence"), assert.AssertionError);
      const reusedHtml = wrap(l, await renderAgentsPage(l, accountDeps({ deferred: null, reused: true, contact }, [])));
      assert.match(reusedHtml, /data-trial-reused/, `presence ${l}: a reused account shows its line`);
      assert.throws(() => checkDeferred(reusedHtml, contact, "presence"), assert.AssertionError);
      const billingPaused = wrap(l, await renderBillingPage(l, billingDeps({ deferred: null, contact }, [conn()])));
      assert.ok(text(billingPaused).includes(A.billing.plan.trialOver), `presence ${l}: « ${A.billing.plan.trialOver} » when not deferred`);
      // Presence: the activation line is still there for a paused and for a reused account (not deferred).
      assert.match(billingPaused, /data-activate/, `presence ${l}: a paused account keeps the activation line`);
      const billingReused = wrap(l, await renderBillingPage(l, billingDeps({ deferred: null, reused: true, contact }, [conn()])));
      assert.match(billingReused, /data-activate/, `presence ${l}: a reused account keeps the activation line`);
      assert.throws(() => checkDeferred(billingPaused, contact, "presence"), assert.AssertionError);
      // Presence: a planted cause attribute is caught.
      const one = wrap(l, await renderAgentsPage(l, accountDeps({ deferred: "key_missing", contact }, [conn()])));
      const planted = one.replace("data-trial-deferred", 'data-trial-deferred="key_missing"');
      assert.notEqual(planted, one, "the plant applies");
      assert.throws(() => checkNoCause(planted, "planted"), assert.AssertionError, `presence ${l}: a planted cause is caught`);
      assert.throws(() => checkNoCause(one.replace("</p>", "<span>lookup_failed</span></p>"), "planted"), assert.AssertionError);
    }
  }
  console.log("  ✓ vox: agents / wizard / billing show the deferred line (fr / en, both contact states), one line, never the cause");
}

// ── 4. Source check: the cause never reaches an owner component ──────────────
/** Strip comments (block + line, not inside "https://…"), so the check reads code only. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const CAUSE_NAME = /\bcause\b|key_missing|lookup_failed|TrialDeferredCause|trialDeferredFrom/;
const OWNER_FILES = [
  "app/[locale]/dashboard/billing/trial-expired-gate.tsx",
  "components/vox/TrialDeferredLine.tsx",
  "components/vox/trial-deferred.ts",
  "components/vox/AgentList.tsx",
  "app/vox-site/[locale]/compte/render.tsx",
  "app/vox-site/[locale]/compte/billing-render.tsx",
];
function checkOwnerSource(rel: string, src: string) {
  assert.doesNotMatch(code(src), CAUSE_NAME, `${rel}: an owner component never names or takes a cause`);
}
/** Every owner client file ("use client", outside app/admin): never the cause. */
function clientFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(path.join(ROOT, dir))) {
    const rel = path.join(dir, e);
    if (e === "node_modules" || e.startsWith(".")) continue;
    if (statSync(path.join(ROOT, rel)).isDirectory()) clientFiles(rel, out);
    else if (/\.(tsx?|jsx?)$/.test(e) && /^\s*["']use client["']/.test(read(rel))) out.push(rel);
  }
  return out;
}
/** The layout hands the gate a BOOLEAN: every code use of `trialDeferred` is one of these three. */
const LAYOUT_USES = [
  /^\s*const trialDeferred = me \? trialDeferredFrom\(me\) : null;$/,
  /^\s*const trialReusedBanner = !!me && trialDeferred === null && trialReusedFrom\(me\);$/,
  /^\s*trialDeferred=\{gateKind === "trial" && trialDeferred !== null\}$/,
];
function checkLayout(src: string) {
  const lines = code(src).split("\n").filter((x) => /\btrialDeferred\b/.test(x));
  assert.equal(lines.length, LAYOUT_USES.length, `layout: ${lines.length} uses of trialDeferred: ${lines.join(" | ")}`);
  for (const x of lines) assert.ok(LAYOUT_USES.some((r) => r.test(x)), `layout: unexpected use « ${x.trim()} »`);
}

{
  for (const rel of OWNER_FILES) checkOwnerSource(rel, read(rel));
  const clients = [...clientFiles("app"), ...clientFiles("components")].filter((f) => !f.startsWith(path.join("app", "admin")));
  assert.ok(clients.includes("app/[locale]/dashboard/billing/trial-expired-gate.tsx"), "the walker sees the gate (a client file)");
  assert.ok(clients.length > 50, `the walker sees the client files (${clients.length})`);
  for (const rel of clients) assert.doesNotMatch(code(read(rel)), /key_missing|lookup_failed|TrialDeferredCause|trialDeferredFrom|trialDeferred[?.]*\.cause/, `${rel}: no cause in an owner client file`);
  const layout = read("app/[locale]/dashboard/layout.tsx");
  checkLayout(layout);
  // Presence controls: a planted cause prop is caught, in a component and in the layout.
  const gate = read(OWNER_FILES[0]);
  const plantedGate = gate.replace("trialDeferred?: boolean;", "trialDeferred?: boolean;\n  cause?: string;");
  assert.notEqual(plantedGate, gate, "the gate plant applies");
  assert.throws(() => checkOwnerSource("planted gate", plantedGate), assert.AssertionError, "presence: a planted `cause` prop is caught");
  const plantedLayout = layout.replace(
    'trialDeferred={gateKind === "trial" && trialDeferred !== null}',
    'trialDeferred={gateKind === "trial" && trialDeferred !== null}\n          deferredCause={trialDeferred?.cause}',
  );
  assert.notEqual(plantedLayout, layout, "the layout plant applies");
  assert.throws(() => checkLayout(plantedLayout), assert.AssertionError, "presence: the cause handed to the gate is caught");
  const plantedLayout2 = layout.replace('trialDeferred={gateKind === "trial" && trialDeferred !== null}', "trialDeferred={trialDeferred}");
  assert.throws(() => checkLayout(plantedLayout2), assert.AssertionError, "presence: the object handed as is, caught");
  // Presence: a comment naming the cause is NOT code (the stripper works), code is.
  assert.doesNotThrow(() => checkOwnerSource("comment", "// the cause stays server-side\nconst a = 1;"));
  assert.throws(() => checkOwnerSource("code", "const a = { cause: 1 };"), assert.AssertionError);
  console.log(`  ✓ source: ${OWNER_FILES.length} owner components + ${clients.length} owner client files never take a cause; the layout hands a boolean`);
}

// ── 5. Admin ─────────────────────────────────────────────────────────────────
{
  assert.equal(trialDeferredLine({ cause: "key_missing" }), "Essai différé : clé de configuration manquante.");
  assert.equal(trialDeferredLine({ cause: "lookup_failed" }), "Essai différé : échec de la vérification de l'historique d'essai.");
  assert.equal(trialDeferredLine(null), null);
  const view = (trialDeferred: NumberStandingView["trialDeferred"]): NumberStandingView => ({
    lines: [{ label: "Statut", value: "trial_paused" }],
    verdict: { kind: "entitled", cost: "trial" },
    verdictText: "Autorisé.",
    tenantKey: null,
    freshTrial: true,
    trialDeferred,
  });
  const render = (v: NumberStandingView) =>
    renderToStaticMarkup(
      createElement(
        AppRouterContext.Provider,
        { value: ROUTER as never },
        createElement(NumberStandingBlock, { userId: "00000000-0000-4000-8000-000000000001", siteName: "Vox Tamara", view: v }),
      ),
    );
  for (const cause of CAUSES) {
    const html = render(view({ cause }));
    assert.ok(text(html).includes(trialDeferredLine({ cause })!), `admin: « ${trialDeferredLine({ cause })} »`);
    assert.match(html, new RegExp(`data-trial-deferred="${cause}"`), `admin: the cause attribute (${cause})`);
    assert.match(html, /data-fresh-trial=""/, "admin: the fresh-trial button stays");
  }
  const none = render(view(null));
  assert.doesNotMatch(none, /data-trial-deferred|Essai différé/, "admin: not deferred → no line");
  console.log("  ✓ admin: « Essai différé : <cause> » for both causes, none when not deferred");
}

vox().then(
  () => console.log("trial-deferred-ui: strings, reception gate, vox pages, cause never at the owner, admin line"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
