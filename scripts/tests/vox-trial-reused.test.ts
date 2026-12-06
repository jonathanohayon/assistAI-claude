// #562 (one trial per verified e-mail): a returning e-mail's account is
// created directly in the ended-trial state (trial_paused, trial_ends_at =
// now). VoxAccountData / VoxBillingData carry #562's trialReused (its
// loadTrialReused dep, fail-open false), read strictly === true.
//   1. reused → « Votre essai a déjà été utilisé avec cette adresse. » + « Voir
//      votre offre » (→ /{locale}/compte/facturation) on the agents page and the
//      wizard (start page AND trial-limit page); no "pendant l'essai" line, no
//      wizard lede;
//   2. reused → the billing page: the sentence (no link: it IS the offer page),
//      no trial part (no "Essai terminé" / "Essai gratuit", no trial line, no
//      trial stops); nothing billed or active: the offer it CAN take (« Offre :
//      49 € par mois… », « Minutes incluses avec l'offre », the extra agent),
//      « Total aujourd'hui 0 € », « Le paiement en ligne ouvre bientôt. »; no
//      « Total par mois », « Inclus dans l'abonnement », « Offre active »,
//      « Active jusqu'au », usage; no released notice (the flag is false);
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
import { formatVoxMoney, voxPricing } from "../../components/vox/pricing";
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
    // #565's ONE read of the users row: a returning e-mail's account is also trial_paused.
    loadTrialState: async () => {
      if (reused === "error") throw new Error("mock read error");
      return { paused: reused, reused };
    },
  };
}
// A paid account (the mutant "paid view shown for reused" renders it).
const PAID: VoxBillingAccount = { subscriptionStatus: "active", trialEndsAt: null, paidUntil: "2027-01-05T10:00:00.000Z", role: "user", site: "vox" };
function billingDeps(reused: Reused, connectors: ConnectorView[], account: VoxBillingAccount = PAUSED): VoxBillingDeps {
  return {
    ...accountDeps(reused, connectors),
    loadAccount: async () => account,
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
  // The VP's wording (06/12), pinned: a fact, never « à activer » while payment is closed.
  assert.deepEqual(
    [VOX_MESSAGES.fr.Vox.account.trialReused.lede, VOX_MESSAGES.fr.Vox.account.trialReused.offerTitle, VOX_MESSAGES.en.Vox.account.trialReused.lede, VOX_MESSAGES.en.Vox.account.trialReused.offerTitle],
    ["L'offre et ce qu'elle comprend.", "L'offre", "The plan and what it includes.", "The plan"],
    "the reused billing lede + panel title",
  );

  // ── The seam itself: strictly === true ─────────────────────────────────────
  assert.equal(voxTrialReused({ trialReused: true }), true);
  for (const v of [{ trialReused: false }, {}, null, undefined, { trialReused: "true" as unknown as boolean }, { trialReused: 1 as unknown as boolean }]) {
    assert.equal(voxTrialReused(v), false, `${JSON.stringify(v)} → not reused`);
  }
  assert.equal((await loadVoxAccount("fr", accountDeps("absent", []))).trialReused, false, "no reader → false");
  assert.equal((await loadVoxAccount("fr", accountDeps("error", []))).trialReused, false, "a read error → false (fail-open)");
  assert.equal((await loadVoxAccount("fr", accountDeps(true, []))).trialReused, true);
  assert.equal((await loadVoxBilling("fr", billingDeps(true, []))).trialReused, true, "the billing data carries it");
  assert.equal((await loadVoxBilling("fr", billingDeps("absent", []))).trialReused, false, "no reader → false (billing)");
  console.log("  ✓ trialReused: read strictly === true, absent / read error → false");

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
      // Nothing billed, nothing active: the offer it CAN take, worded as an offer.
      const tx = text(html);
      const P = voxPricing({ catalogue: defaultProductCatalogue() })!;
      const money = (v: number) => formatVoxMoney(v, l).replace(/[  ]/g, " ");
      assert.match(html, /data-pricing="offer"/, `${l} billing: the offer table`);
      assert.ok(tx.includes(`${A.trialReused.offerTitle} `), `${l} billing: « ${A.trialReused.offerTitle} »`);
      assert.ok(tx.includes(`${A.trialReused.offer} ${A.billing.included.subscriptionHint} ${voxT(l)("account.billing.included.perMonth", { price: money(P.base) }).replace(/[  ]/g, " ")}`), `${l} billing: the offer's price, as an offer`);
      assert.ok(tx.includes(`${A.billing.included.minutesPlan} `), `${l} billing: « ${A.billing.included.minutesPlan} »`);
      assert.ok(tx.includes(`${A.billing.included.extra} ${A.billing.included.extraHint} ${voxT(l)("account.billing.included.perMonth", { price: money(P.extra) }).replace(/[  ]/g, " ")}`), `${l} billing: the extra agent's price`);
      assert.ok(tx.includes(`${A.trialReused.totalToday} ${money(0)}`), `${l} billing: « ${A.trialReused.totalToday} ${money(0)} »`);
      assert.ok(tx.includes(V.activate.text), `${l} billing: « ${V.activate.text} »`);
      // #557's trial wording never reaches a reused account (it has no trial): its own lede instead.
      assert.ok(tx.includes(A.trialReused.lede), `${l} billing: the reused lede « ${A.trialReused.lede} »`);
      // VP 06/12: payment is closed, so the page never speaks of activating (« L'offre », not « L'offre à activer »).
      // The « activer » wording comes back with PLAN_CHECKOUT (see the activate guard's notes in vox-help).
      assert.doesNotMatch(tx, /\bactiv(?:er|ez|ate)\b|à activer|can activate|to activate/i, `${l} billing: no « activer » / "activate" while payment is closed`);
      for (const w of [A.billing.ledeTrial, A.billing.lede, A.billing.agents.labelTrial, A.billing.agents.includedTrial, A.billing.included.trialTitle, A.billing.included.afterTrial]) {
        assert.ok(!tx.includes(w), `${l} billing: no « ${w} »`);
      }
      for (const w of [A.billing.agents.included, A.billing.agents.total, A.billing.plan.active, A.billing.plan.activeUntil, A.billing.included.subscription, A.billing.usage.title, V.pricing.minutes]) {
        assert.ok(!new RegExp(`(^|\\s)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(tx), `${l} billing: no « ${w} » (nothing billed or active)`);
      }
      assert.ok(!tx.includes(V.pricing.minutesShared.split(" {")[0].replace("{minutes}", String(P.minutes))), `${l} billing: no monthly usage rule`);
      assert.doesNotMatch(html, /data-usage|data-agent-prices|data-overage/, `${l} billing: no usage, no per-agent total`);
      assert.ok(!new RegExp(`${A.billing.agents.total}`).test(tx), `${l} billing: no « Total 49 € »`);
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
    const billing = async (r: Reused, list: ConnectorView[], account: VoxBillingAccount = PAUSED) => wrap(l, await renderBillingPage(l, billingDeps(r, list, account)));

    // ── 1. Reused: agents + wizard ────────────────────────────────────────────
    const agentsEmpty = await agents(true, []);
    checkReusedWithLink(agentsEmpty, "agents (no agent)");
    const agentsOne = await agents(true, ONE());
    checkReusedWithLink(agentsOne, "agents (one agent, trial limit)");
    assert.doesNotMatch(agentsOne, /data-add="trial"/, `${l}: no trial add line`);
    // #567 (VP 06/12): the card of an agent with NO number of its own: « En pause », « Pas encore de numéro »,
    // no setup hint, no « Reprendre » (its number step would only refuse), no card action at all.
    const checkReusedCard = (html: string, what: string) => {
      const card = html.slice(html.indexOf('<li class="vx-agent"'), html.indexOf("</li>", html.indexOf('<li class="vx-agent"')) + 5);
      assert.ok(card.length > 20, `${l} ${what}: the card is there`);
      assert.match(card, /data-pill="paused"/, `${l} ${what}: the paused pill`);
      assert.ok(text(card).includes(A.agents.paused), `${l} ${what}: « ${A.agents.paused} »`);
      assert.ok(text(card).includes(A.agents.noNumber), `${l} ${what}: « ${A.agents.noNumber} »`);
      assert.ok(!text(card).includes(A.agents.setup.no_number), `${l} ${what}: no « ${A.agents.setup.no_number} »`);
      assert.ok(!/data-pill="setup_incomplete"|À terminer|Unfinished/.test(card), `${l} ${what}: no « À terminer »`);
      assert.doesNotMatch(card, /data-resume|\?agent=/, `${l} ${what}: no « Reprendre »`);
      assert.doesNotMatch(card, /data-see-plan/, `${l} ${what}: no card action (the page's one link is above)`);
    };
    const NO_NUMBER = () => [conn({ numberE164: null, state: "setup_incomplete" as ConnectorView["state"] })];
    const agentsIdle = await agents(true, NO_NUMBER());
    checkReusedCard(agentsIdle, "agents (an agent without a number)");
    // (the account nav's « Facturation » tab also links to billing: count the « Voir votre offre » links themselves)
    assert.equal(agentsIdle.split(`>${SEE}</a>`).length - 1, 1, `${l}: one « ${SEE} » on the page`);
    // Mutants (the card rules): Reprendre / « À terminer » / the setup hint back on a reused card.
    // (each edit lands INSIDE the agent card, before its own closing </li>)
    const intoCard = (html: string, extra: string) => {
      const at = html.indexOf("</li>", html.indexOf('<li class="vx-agent"'));
      return html.slice(0, at) + extra + html.slice(at);
    };
    const resumeMut = intoCard(agentsIdle, '<p class="vx-agent__open" data-resume><a href="/x?agent=1">Reprendre</a></p>');
    assert.throws(() => checkReusedCard(resumeMut, "mutant"), assert.AssertionError, `${l}: mutant "Reprendre on a reused card" is caught`);
    assert.throws(() => checkReusedCard(agentsIdle.replace('data-pill="paused"', 'data-pill="setup_incomplete"'), "mutant"), assert.AssertionError, `${l}: mutant "À terminer on a reused card" is caught`);
    assert.throws(() => checkReusedCard(intoCard(agentsIdle, `<p class="vx-agent__warn">${A.agents.setup.no_number}</p>`), "mutant"), assert.AssertionError, `${l}: mutant "Attribuez on a reused card" is caught`);
    // Not reused: the same agent keeps its normal unfinished card (« À terminer » + Reprendre).
    const notReusedIdle = await agents(false, NO_NUMBER());
    assert.throws(() => checkReusedCard(notReusedIdle, "not reused"), assert.AssertionError, `${l}: not reused → the normal card stays`);
    const wizStart = await wizard(true, []);
    checkReusedWithLink(wizStart, "wizard start");
    assert.ok(!text(wizStart).includes(A.wizard.lede), `${l} wizard start: no lede (no trial promise)`);
    const wizLimit = await wizard(true, ONE());
    checkReusedWithLink(wizLimit, "wizard limit page");
    assert.match(wizLimit, /data-wizard="cant_add"/);
    assert.doesNotMatch(wizLimit, /data-add="trial"/, `${l} wizard limit: no trial line`);
    // #557's ways out stay: back to its agent; the offer link once (the reused line carries it).
    assert.match(wizLimit, /data-limit-resume/, `${l} wizard limit: « ${A.agents.resumeYours} » stays`);
    assert.equal(wizLimit.split(`href="${BILLING}"`).length - 1, 1, `${l} wizard limit: one link to the offer`);
    console.log(`  ✓ ${l}: reused → the sentence + « ${SEE} » on agents and the wizard, no trial wording`);

    // ── 2. Reused: billing ───────────────────────────────────────────────────
    const billingData = await loadVoxBilling(l, billingDeps(true, ONE()));
    assert.equal(billingData.numberReleasedAtPause, false, `${l}: a reused account's released flag is false`);
    assert.equal(billingData.plan.kind, "trial_over", `${l}: created ended (trial_ends_at = now)`);
    const billingReused = await billing(true, ONE());
    checkReusedBilling(billingReused);
    checkReusedBilling(await billing(true, []));
    // The offer's minutes are the CATALOGUE's (pricing.minutes), never the trial's (lib/trial, trialTerms).
    const P250 = { ...voxPricing({ catalogue: defaultProductCatalogue() })!, minutes: 250 };
    const html250 = wrap(l, await renderBillingPage(l, { ...billingDeps(true, ONE()), loadPricing: async () => P250, trialTerms: { minutes: 100, days: 14 } }));
    const offerPanel = (html: string) => html.slice(html.indexOf('<div data-pricing="offer"'), html.indexOf("data-activate"));
    const checkOfferMinutes = (html: string) => {
      const panel = text(offerPanel(html));
      assert.ok(panel.length > 0, `${l}: the offer panel is found`);
      assert.ok(panel.includes(voxT(l)("pricing.minutesValue", { minutes: 250 })), `${l}: the offer's minutes = the catalogue's (250)`);
      assert.ok(!/(^|\D)100(\D|$)/.test(panel), `${l}: the trial's 100 minutes nowhere in the offer panel`);
    };
    checkOfferMinutes(html250);
    // Mutant: the panel reading TRIAL_MINUTES_INCLUDED / the trial terms (100) instead of the catalogue.
    const mT = html250.replace(offerPanel(html250), offerPanel(html250).replace(/250/g, "100"));
    assert.notEqual(mT, html250, "the minutes mutant applies");
    assert.throws(() => checkOfferMinutes(mT), assert.AssertionError, `${l}: mutant "offer minutes from the trial terms" is caught`);
    console.log(`  ✓ ${l}: reused → billing: the sentence, the plan, no trial part, no released notice, catalogue minutes`);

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
    assert.ok(text(billingFalse).includes(A.billing.ledeTrial), `${l}: not reused → the trial lede stays`);
    // Mutant: the trial lede shown for a reused account.
    assert.throws(() => checkReusedBilling(billingReused.replace(A.trialReused.lede.replace(/'/g, "&#x27;"), A.billing.ledeTrial.replace(/'/g, "&#x27;"))), assert.AssertionError, `${l}: mutant "trial lede when reused" is caught`);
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
    // (d) the paid view (its subscription table, usage, per-agent total, "Offre active") shown for reused.
    const paidPage = await billing(false, ONE(), PAID);
    assert.ok(text(paidPage).includes(A.billing.agents.total) && text(paidPage).includes(A.billing.plan.active), `${l}: the paid view has its total and its active state`);
    const paidPart = paidPage.slice(paidPage.indexOf("<div data-pricing="), paidPage.indexOf('<div class="vx-account" data-payments'));
    assert.ok(paidPart.length > 0, "the paid part is found");
    // The flag never changes a paid page (reused applies to the ended-trial state only).
    const stripIds = (s: string) => s.replace(/00000000-0000-4000-8000-\d{12}/g, "ID");
    assert.equal(stripIds(await billing(true, ONE(), PAID)), stripIds(paidPage), `${l}: a paid account with the flag → the paid page, unchanged`);
    const offerStart = billingReused.indexOf('<div data-pricing="offer"');
    const offerEnd = billingReused.indexOf("<div", billingReused.indexOf("data-activate") - 40);
    const mD = billingReused.slice(0, offerStart) + paidPart + billingReused.slice(offerEnd);
    assert.notEqual(mD, billingReused, "the mutant applies");
    assert.throws(() => checkReusedBilling(mD), assert.AssertionError, `${l}: mutant "paid view in place of the offer" is caught`);
    const mD2 = billingReused.replace('<div data-pricing="offer"', `${paidPart}<div data-pricing="offer"`);
    assert.throws(() => checkReusedBilling(mD2), assert.AssertionError, `${l}: mutant "paid view next to the offer" is caught`);
    const mD3 = billingReused.replace(SENTENCE, A.billing.plan.active);
    assert.throws(() => checkReusedBilling(mD3), assert.AssertionError, `${l}: mutant "Offre active" state is caught`);
    console.log(`  ✓ ${l}: mutants caught (trial wording when reused, sentence when false, trial part kept, paid view shown)`);
  }
  console.log("vox-trial-reused: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
