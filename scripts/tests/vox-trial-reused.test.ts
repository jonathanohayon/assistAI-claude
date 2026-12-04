// #562 (one trial per verified e-mail): a returning e-mail's account is
// created directly in the ended-trial state (trial_paused, trial_ends_at =
// now). Until #562 lands, trialReused is an OPTIONAL seam on VoxAccountData /
// VoxBillingData (TODO tamaraVlad #562), read strictly === true.
//   1. reused → « Votre essai a déjà été utilisé avec cette adresse. » + « Voir
//      votre offre » (→ /{locale}/compte/facturation) on the agents page and the
//      wizard (start page AND trial-limit page); no "pendant l'essai" line, no
//      wizard lede;
//   2. reused → the billing page: the sentence (no link: it IS the offer page),
//      no trial part (no "Essai terminé" / "Essai gratuit", no trial line, no
//      trial stops), the plan as for a paid account; no released notice (the
//      released flag is false);
//   3. false / absent / a read error → every page byte-identical to today's;
//   4. mutants: trial wording shown for a reused account, the sentence shown
//      when false, the trial part kept in billing → the checks fail.
// Mock data only (+33 1 00 00 00 0x), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-trial-reused.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { loadVoxAccount } from "../../app/vox-site/[locale]/compte/account-source";
import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import { loadVoxBilling, type VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import { renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import type { VoxBillingAccount } from "../../components/vox/billing";
import { VOX_MESSAGES, voxMessages, voxT } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxPricing } from "../../components/vox/pricing";
import { voxHref } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { voxTrialReused } from "../../components/vox/trial-reused";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { defaultConnectorLimits } from "../../lib/connectors/limits";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/ | /g, " ")
    .replace(/\s+/g, " ");

const NOW = new Date("2026-12-05T10:00:00.000Z");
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
// The paused trial account (#562's returning e-mail, or a trial that ended): in trial, cap 1.
const pageOf = (connectors: ConnectorView[]): ConnectorsPageView => ({
  connectors,
  limits: { max: 1, used: connectors.length, inTrial: true },
  canAdd: connectors.length >= 1 ? { ok: false, reason: "trial_limit" } : { ok: true, price: null },
  legacyConversion: { willConvert: false, numberE164: null },
});
const ENV = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry" };
// #562: created directly ended (trial_ends_at = now).
const PAUSED: VoxBillingAccount = { subscriptionStatus: "trial_paused", trialEndsAt: NOW.toISOString(), paidUntil: null, role: "user", site: "vox" };

/** reused: true / false / "absent" (no reader) / "error" (the reader throws). */
type Reused = boolean | "absent" | "error";
function accountDeps(reused: Reused, connectors: ConnectorView[]): VoxAccountDeps {
  const d: VoxAccountDeps = {
    userId: async () => "user-mock",
    isAdmin: async () => false,
    loadPage: async () => pageOf(connectors),
    loadVoiceChoice: async () => null,
    env: ENV,
  };
  if (reused === "absent") return d;
  return {
    ...d,
    loadTrialReused: async () => {
      if (reused === "error") throw new Error("mock read error");
      return reused;
    },
  };
}
function billingDeps(reused: Reused, connectors: ConnectorView[]): VoxBillingDeps {
  return {
    ...accountDeps(reused, connectors),
    loadAccount: async () => PAUSED,
    trialSecondsUsed: async () => 0,
    loadPayments: async () => [],
    loadConnectorRows: async () => connectors.map((c, i) => ({ id: c.id, createdAt: new Date(NOW.getTime() - (10 - i) * 1000) })),
    loadPricing: async () => voxPricing({ catalogue: defaultProductCatalogue() }),
    loadConnectorLimits: async () => defaultConnectorLimits(),
    loadUsage: async () => null,
    // A reused account's number was never released at a pause (#562: no pause event).
    loadNumberReleasedAtPause: async () => false,
    supportEmail: null,
    now: () => NOW,
  };
}

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

/** The <p|span data-trial-reused …>…</…> element, or "". */
function reusedEl(html: string): string {
  const m = html.match(/<(p|span)[^>]*data-trial-reused[^>]*>[\s\S]*?<\/\1>/);
  return m ? m[0] : "";
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── The seam itself: strictly === true ─────────────────────────────────────
  assert.equal(voxTrialReused({ trialReused: true }), true);
  for (const v of [{ trialReused: false }, {}, null, undefined, { trialReused: "true" as unknown as boolean }, { trialReused: 1 as unknown as boolean }]) {
    assert.equal(voxTrialReused(v), false, `${JSON.stringify(v)} → not reused`);
  }
  assert.equal((await loadVoxAccount("fr", accountDeps("absent", []))).trialReused, undefined, "no reader → no field");
  assert.equal((await loadVoxAccount("fr", accountDeps("error", []))).trialReused, false, "a read error → false (fail-open)");
  assert.equal((await loadVoxAccount("fr", accountDeps(true, []))).trialReused, true);
  assert.equal((await loadVoxBilling("fr", billingDeps(true, []))).trialReused, true, "the billing data carries it");
  assert.equal((await loadVoxBilling("fr", billingDeps("absent", []))).trialReused, undefined);
  console.log("  ✓ seam: optional, read strictly === true, fail-open");

  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const A = V.account;
    const SENTENCE = A.trialReused.line;
    const SEE = A.trialReused.seePlan;
    const BILLING = voxHref(l, "billing");
    assert.equal(
      SENTENCE,
      l === "fr" ? "Votre essai a déjà été utilisé avec cette adresse." : "Your trial has already been used with this address.",
      `${l}: the sentence, word for word`,
    );
    assert.equal(SEE, l === "fr" ? "Voir votre offre" : "See your plan");
    assert.equal(BILLING, `/${l}/compte/facturation`);
    const TRIAL_LINE = voxT(l)("account.agents.trial", { max: 1 });
    const TRIAL_WORDS = [A.billing.plan.trialOver, A.billing.plan.trial, A.billing.plan.trialEnds];
    const STOPS = A.billing.usage.trialStops.split(" {")[0];

    // ── Checks (used on the real pages AND on the mutants below) ───────────
    /** A reused agents / wizard page: the sentence + the link, no trial line. */
    const checkReusedWithLink = (html: string, what: string) => {
      const el = reusedEl(html);
      assert.ok(el, `${l} ${what}: the sentence element`);
      assert.ok(text(el).includes(SENTENCE), `${l} ${what}: « ${SENTENCE} »`);
      assert.ok(el.includes(`href="${BILLING}"`) && text(el).includes(SEE), `${l} ${what}: « ${SEE} » → ${BILLING}`);
      assert.ok(!text(html).includes(TRIAL_LINE), `${l} ${what}: no "during the trial" line`);
      for (const w of TRIAL_WORDS) assert.ok(!text(html).includes(w), `${l} ${what}: no « ${w} »`);
    };
    /** A reused billing page: the sentence (no link), no trial part, no released notice. */
    const checkReusedBilling = (html: string) => {
      const el = reusedEl(html);
      assert.ok(el && text(el).includes(SENTENCE), `${l} billing: « ${SENTENCE} »`);
      assert.ok(!el.includes("href="), `${l} billing: no link on the offer page itself`);
      assert.ok(!text(html).includes(SEE), `${l} billing: no « ${SEE} » on the billing page`);
      for (const w of TRIAL_WORDS) assert.ok(!text(html).includes(w), `${l} billing: no « ${w} »`);
      assert.doesNotMatch(html, /data-trial-left|data-trial-stops|data-trial-facts/, `${l} billing: no trial part`);
      assert.ok(!text(html).includes(STOPS), `${l} billing: no trial stops`);
      assert.ok(!text(html).includes(A.billing.included.minutesPlan), `${l} billing: the plan's minutes, as for a paid plan`);
      assert.ok(text(html).includes(V.pricing.minutes), `${l} billing: « ${V.pricing.minutes} »`);
      assert.match(html, /data-pricing="catalogue"/, `${l} billing: the plan table (catalogue)`);
      assert.doesNotMatch(html, /data-number-released/, `${l} billing: no released notice`);
      assert.ok(!/libéré|released/i.test(text(html)), `${l} billing: no « libéré » / released wording`);
    };
    /** Not reused: no sentence anywhere. */
    const checkNoSentence = (html: string, what: string) => {
      assert.equal(reusedEl(html), "", `${l} ${what}: no sentence element`);
      assert.ok(!text(html).includes(SENTENCE), `${l} ${what}: no « ${SENTENCE} »`);
    };

    const ONE = () => [conn()];
    const agents = async (r: Reused, list: ConnectorView[]) => wrap(l, await renderAgentsPage(l, accountDeps(r, list)));
    const wizard = async (r: Reused, list: ConnectorView[]) => wrap(l, await renderWizardPage(l, accountDeps(r, list), null));
    const billing = async (r: Reused, list: ConnectorView[]) => wrap(l, await renderBillingPage(l, billingDeps(r, list)));

    // ── 1. Reused: agents + wizard ────────────────────────────────────────────
    const agentsEmpty = await agents(true, []);
    checkReusedWithLink(agentsEmpty, "agents (no agent)");
    const agentsOne = await agents(true, ONE());
    checkReusedWithLink(agentsOne, "agents (one agent, trial limit)");
    assert.doesNotMatch(agentsOne, /data-add="trial"/, `${l}: no trial add line`);
    const wizStart = await wizard(true, []);
    checkReusedWithLink(wizStart, "wizard start");
    assert.ok(!text(wizStart).includes(A.wizard.lede), `${l} wizard start: no lede (no trial promise)`);
    const wizLimit = await wizard(true, ONE());
    checkReusedWithLink(wizLimit, "wizard limit page");
    assert.match(wizLimit, /data-wizard="cant_add"/);
    assert.doesNotMatch(wizLimit, /data-add="trial"/, `${l} wizard limit: no trial line`);
    console.log(`  ✓ ${l}: reused → the sentence + « ${SEE} » on agents and the wizard, no trial wording`);

    // ── 2. Reused: billing ───────────────────────────────────────────────────
    const billingData = await loadVoxBilling(l, billingDeps(true, ONE()));
    assert.equal(billingData.numberReleasedAtPause, false, `${l}: a reused account's released flag is false`);
    assert.equal(billingData.plan.kind, "trial_over", `${l}: created ended (trial_ends_at = now)`);
    const billingReused = await billing(true, ONE());
    checkReusedBilling(billingReused);
    checkReusedBilling(await billing(true, []));
    console.log(`  ✓ ${l}: reused → billing: the sentence, the plan, no trial part, no released notice`);

    // ── 3. false / absent / a read error → unchanged ──────────────────────────
    for (const [what, render] of [
      ["agents (no agent)", () => agents("absent", [])],
      ["agents (one agent)", () => agents("absent", ONE())],
      ["wizard start", () => wizard("absent", [])],
      ["wizard limit", () => wizard("absent", ONE())],
      ["billing", () => billing("absent", ONE())],
    ] as const) {
      const base = await render();
      checkNoSentence(base, `${what} (absent)`);
      const r = what.startsWith("agents") ? agents : what.startsWith("wizard") ? wizard : billing;
      const list = what.includes("one") || what.includes("limit") || what === "billing" ? ONE() : [];
      for (const v of [false, "error"] as const) {
        const html = await r(v, list.map((c) => ({ ...c })));
        // Same page as today's, byte for byte (the ids are fresh: compare without them).
        const strip = (s: string) => s.replace(/00000000-0000-4000-8000-\d{12}/g, "ID");
        assert.equal(strip(html), strip(base), `${l} ${what}: ${String(v)} → unchanged`);
      }
    }
    const agentsFalse = await agents(false, ONE());
    assert.ok(text(agentsFalse).includes(TRIAL_LINE), `${l}: not reused → the "during the trial" line stays`);
    assert.ok(text(await wizard(false, [])).includes(A.wizard.lede), `${l}: not reused → the wizard lede stays`);
    const billingFalse = await billing(false, ONE());
    assert.ok(text(billingFalse).includes(A.billing.plan.trialOver), `${l}: not reused → « ${A.billing.plan.trialOver} » stays`);
    assert.match(billingFalse, /data-trial-stops/, `${l}: not reused → the trial stops stay`);
    console.log(`  ✓ ${l}: false / absent / read error → every page unchanged`);

    // ── 4. Mutants ───────────────────────────────────────────────────────────
    // (a) the trial-ended wording shown for a reused account.
    const mA = billingReused.replace(SENTENCE, `${SENTENCE} ${A.billing.plan.trialOver}`);
    assert.throws(() => checkReusedBilling(mA), assert.AssertionError, `${l}: mutant "trial ended shown when reused" is caught`);
    const mA2 = agentsOne.replace("</ul>", `</ul><p class="vx-note vx-account__add" data-add="trial">${TRIAL_LINE}</p>`);
    assert.throws(() => checkReusedWithLink(mA2, "agents"), assert.AssertionError, `${l}: mutant "trial line shown when reused" is caught`);
    // (b) the sentence shown when false.
    const mB = agentsFalse.replace("</ul>", `</ul>${reusedEl(agentsOne)}`);
    assert.throws(() => checkNoSentence(mB, "agents"), assert.AssertionError, `${l}: mutant "sentence shown when false" is caught`);
    // (c) the trial part kept in billing.
    const mC = billingReused.replace("<div data-pricing=", `<p class="vx-note" data-trial-stops>${STOPS}</p><div data-pricing=`);
    assert.notEqual(mC, billingReused, "the mutant applies");
    assert.throws(() => checkReusedBilling(mC), assert.AssertionError, `${l}: mutant "trial part kept in billing" is caught`);
    assert.throws(() => checkReusedBilling(billingFalse), assert.AssertionError, `${l}: the unchanged (trial) billing page fails the reused check`);
    console.log(`  ✓ ${l}: mutants caught (trial wording when reused, sentence when false, trial part kept)`);
  }
  console.log("vox-trial-reused: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
