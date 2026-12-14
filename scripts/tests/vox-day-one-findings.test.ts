// The vox DAY-ONE rehearsal findings, one behavioural test each (FR + EN):
//   F1 the wizard's "Testez" step reads as done ONLY from the agent's STORED
//      last test (lastTestOk + lastTestAt, a resumed agent's row or a test
//      answer's lastTestAt), never from having walked past it: skipped / never
//      run / failed → « Testez (pas encore fait) », no check;
//   F2 the trial-limit page is never a dead end: « Reprendre votre agent »
//      (its page, or the wizard's resume link when it has no number) and
//      « Voir votre offre » (billing); the paid maximum gets « Voir votre offre »;
//   F3 the trial billing's main table holds the trial's facts only (length,
//      minutes, agent cap, no card, « Total aujourd'hui : 0 € »); the plan,
//      its minutes, the extra agent and the paid limit sit under « Après l'essai »;
//   F5 « Dernier test » follows a test run on the page (no reload);
//   F6 the number step says the country BEFORE the purchase, from the
//      configured countries (never typed in the component).
// Dates are written in the site's zone (Europe/Paris): run under any TZ
// (the checks run it in the local zone and under TZ=UTC).
// Mutants are run by hand (see the PR). Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-day-one-findings.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import type { VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { lastTestRowText } from "../../components/vox/AgentEditor";
import { voxAgentOf } from "../../components/vox/agents";
import { AgentWizard } from "../../components/vox/AgentWizard";
import { VOX_MESSAGES, voxMessages, voxT } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { numberCountryLine } from "../../components/vox/number-country";
import { formatVoxMoney, voxPricing } from "../../components/vox/pricing";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createConnectorEditor } from "../../lib/connectors/client/connector-editor-store";
import { WIZARD_COUNTRY } from "../../lib/connectors/client/wizard-requests";
import { createWizard, wizardTestDone, type WizardInput } from "../../lib/connectors/client/wizard-store";
import { maxConnectors } from "../../lib/connectors/entitlement";
import { defaultConnectorLimits } from "../../lib/connectors/limits";
import { CONNECTOR_NUMBER_COUNTRIES } from "../../lib/connectors/numbers-switch";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { TRIAL_DURATION_MS, TRIAL_MINUTES_INCLUDED } from "../../lib/trial";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const AT = "2026-12-04T10:00:00.000Z";
/** AT in the site's zone (Europe/Paris, UTC+1 in December), as the account pages write it. */
// F4 merged in: a fresh « Dernier test » is written in the ACCOUNT's zone, never Paris by default.
const ACCOUNT_ZONE = "America/New_York";
const AT_TEXT_NY: Record<VoxLocale, string> = { fr: "4 déc. 2026, 05:00", en: "4 Dec 2026, 05:00" };

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+972500000001",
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
const pageOf = (connectors: ConnectorView[], canAdd: ConnectorsPageView["canAdd"], inTrial: boolean): ConnectorsPageView => ({
  connectors,
  limits: { max: inTrial ? 1 : 5, used: connectors.length, inTrial },
  canAdd,
  legacyConversion: { willConvert: false, numberE164: null },
});
const DRY = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry" };
function accountDeps(page: ConnectorsPageView, env: Record<string, string | undefined> = DRY): VoxAccountDeps {
  return { userId: async () => "user-mock", isAdmin: async () => false, loadPage: async () => page, loadVoiceChoice: async () => null, env };
}

/** A scripted test route (and nothing else). */
function testServer(answer: { status: number; body: unknown }) {
  const calls: string[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/test")) return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "Content-Type": "application/json" } });
    if (url.includes("/numbers/propose")) return new Response(JSON.stringify({ number: { e164: "+972500000101" } }), { status: 200 });
    return new Response(JSON.stringify({ error: "unscripted" }), { status: 500 });
  };
  return { calls, fetchImpl };
}
const wizardInput = (fetchImpl: WizardInput["fetchImpl"], over: Partial<WizardInput> = {}): WizardInput => ({
  writable: true,
  numbersOpen: true,
  allowedPorts: ALLOWED_PORTS,
  voiceIds: [],
  fetchImpl,
  newKey: () => "key-mock",
  retryDelayMs: 0,
  ...over,
});

/** The stepper's <li> for one step, from the rendered markup. */
function stepItems(html: string): string[] {
  const nav = html.match(/<ol class="vx-wizard__steps">([\s\S]*?)<\/ol>/);
  assert.ok(nav, "the stepper is rendered");
  return [...nav[1].matchAll(/<li\b[\s\S]*?<\/li>/g)].map((m) => m[0]);
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── F1: "Testez" done only from the STORED last test ─────────────────────
  {
    const RESUMED = { id: "11111111-1111-4111-8111-111111111111", name: "agent-commandes", mode: "lead" as const };
    // The store: a resumed agent with no stored test → not done.
    const none = createWizard(wizardInput(testServer({ status: 500, body: {} }).fetchImpl, { resume: RESUMED }));
    assert.equal(none.get().step, "number");
    assert.equal(wizardTestDone(none.get()), false, "resumed, never tested → not done (walking past is not a test)");
    // A stored pass on the agent → done; a stored failure → not done.
    assert.equal(wizardTestDone(createWizard(wizardInput(testServer({ status: 500, body: {} }).fetchImpl, { resume: { ...RESUMED, lastTestAt: AT, lastTestOk: true } })).get()), true);
    assert.equal(wizardTestDone(createWizard(wizardInput(testServer({ status: 500, body: {} }).fetchImpl, { resume: { ...RESUMED, lastTestAt: AT, lastTestOk: false } })).get()), false);
    // In this session: only a pass the server STORED (its answer carries lastTestAt).
    for (const [answer, done, why] of [
      [{ status: 200, body: { ok: true, ms: 812, mode: "lead", budgetMs: 2500, lastTestAt: AT } }, true, "a stored pass"],
      [{ status: 200, body: { ok: true, ms: 812 } }, false, "a pass with no lastTestAt (nothing stored)"],
      [{ status: 200, body: { ok: false, reason: "timeout", lastTestAt: AT } }, false, "a stored failure"],
      [{ status: 429, body: { error: "rate_limited" } }, false, "a refused test"],
    ] as const) {
      const w = createWizard(wizardInput(testServer(answer).fetchImpl, { resume: RESUMED }));
      w.back(); // number → test
      await w.runTest("fr");
      assert.equal(wizardTestDone(w.get()), done, `${why} → ${done ? "done" : "not done"}`);
    }
    // A stored pass, then the mode saved: the server clears it, the step follows.
    {
      const f = testServer({ status: 200, body: { ok: true, ms: 800, lastTestAt: AT } });
      const fetchImpl: WizardInput["fetchImpl"] = async (url, init) =>
        init?.method === "PATCH" ? new Response(JSON.stringify({ connector: { id: RESUMED.id } }), { status: 200 }) : f.fetchImpl(url, init);
      const w = createWizard(wizardInput(fetchImpl, { resume: { ...RESUMED, url: "https://agent.example.test/x" } }));
      w.back();
      await w.runTest("fr");
      assert.equal(wizardTestDone(w.get()), true);
      w.back();
      w.setMode("voice");
      await w.submitDetails();
      assert.equal(wizardTestDone(w.get()), false, "a saved mode change voids the stored pass");
    }

    // The page: « Reprendre » on an untested agent → « Testez (pas encore fait) », no check.
    for (const l of VOX_LOCALES) {
      const W = VOX_MESSAGES[l].Vox.account.wizard;
      const untested = conn({ name: "sans-numero", numberE164: null });
      const passed = conn({ name: "teste", numberE164: null, lastTestAt: AT, lastTestOk: true });
      const failed = conn({ name: "echoue", numberE164: null, lastTestAt: AT, lastTestOk: false });
      const page = pageOf([untested, passed, failed], { ok: false, reason: "trial_limit" }, true);
      const html = async (id: string) => wrap(l, await renderWizardPage(l, accountDeps(page), id));
      // Direction C (13/12): the done marker is the drawn check glyph (DrawnCheck), no longer a "✓" character.
      const CHECK = "data-vx-check";
      for (const [agent, done] of [
        [untested, false],
        [failed, false],
        [passed, true],
      ] as const) {
        const items = stepItems(await html(agent.id));
        const [details, test, number] = items;
        assert.ok(details.includes(CHECK) && details.includes("data-done"), `${l}: « ${W.steps.details} » is done`);
        assert.ok(number.includes('aria-current="step"'), `${l}: the number step is current`);
        if (done) {
          assert.ok(test.includes(CHECK) && test.includes("data-done") && text(test).includes(W.stepDone), `${l}: a stored pass → « ${W.steps.test} » done`);
          assert.ok(!text(test).includes(W.stepNotDone), `${l}: a stored pass → no "not done"`);
        } else {
          assert.ok(!test.includes(CHECK) && !test.includes("data-done"), `${l}: ${agent.name}: no false check on « ${W.steps.test} »`);
          assert.ok(text(test).includes(`${W.steps.test} (${W.stepNotDone})`), `${l}: ${agent.name}: « ${W.steps.test} (${W.stepNotDone}) »`);
          assert.ok(!text(test).includes(`(${W.stepDone})`), `${l}: ${agent.name}: never read as done`);
        }
      }
    }
    assert.equal(VOX_MESSAGES.fr.Vox.account.wizard.stepNotDone, "pas encore fait");
    assert.equal(VOX_MESSAGES.en.Vox.account.wizard.stepNotDone, "not done yet");
    console.log("  ✓ F1: « Testez » done only from the stored last test (resume, skip, fail, pass, mode change)");
  }

  // ── F2: the trial limit is never a dead end ──────────────────────────────
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.account.agents;
    const billing = `href="/${l}/compte/facturation"`;
    // The one agent, with its number → its page.
    const online = conn();
    const trial = wrap(l, await renderWizardPage(l, accountDeps(pageOf([online], { ok: false, reason: "trial_limit" }, true)), null));
    assert.ok(trial.includes('data-add="trial"'), `${l}: the trial line stays`);
    assert.ok(text(trial).includes(A.resumeYours) && trial.includes(`href="/${l}/compte/agents/${online.id}"`), `${l}: « ${A.resumeYours} » → the agent's page`);
    assert.ok(text(trial).includes(A.seePlan) && trial.includes(billing), `${l}: « ${A.seePlan} » → billing`);
    // The one agent left before its number → the wizard's resume link.
    const numberless = conn({ numberE164: null });
    const unfinished = wrap(l, await renderWizardPage(l, accountDeps(pageOf([numberless], { ok: false, reason: "trial_limit" }, true)), null));
    assert.ok(unfinished.includes(`href="/${l}/compte/agents/nouveau?agent=${numberless.id}"`), `${l}: unfinished agent → the resume link`);
    // The paid maximum: « Voir votre offre » (no resume: several agents, the list is the back link).
    const max = wrap(l, await renderWizardPage(l, accountDeps(pageOf([conn(), conn()], { ok: false, reason: "max_reached" }, false)), null));
    assert.ok(max.includes('data-add="max"') && text(max).includes(A.seePlan) && max.includes(billing), `${l}: max → « ${A.seePlan} »`);
    assert.ok(!text(max).includes(A.resumeYours), `${l}: max → no resume link`);
    // Orders closed: neither (adding is not open, nothing to buy).
    const soon = wrap(l, await renderWizardPage(l, accountDeps(pageOf([conn()], { ok: false, reason: "orders_closed" }, false)), null));
    assert.ok(!text(soon).includes(A.seePlan) && !text(soon).includes(A.resumeYours), `${l}: orders closed → no limit links`);
  }
  assert.deepEqual([VOX_MESSAGES.fr.Vox.account.agents.resumeYours, VOX_MESSAGES.fr.Vox.account.agents.seePlan], ["Reprendre votre agent", "Voir votre offre"]);
  assert.deepEqual([VOX_MESSAGES.en.Vox.account.agents.resumeYours, VOX_MESSAGES.en.Vox.account.agents.seePlan], ["Resume your agent", "See your plan"]);
  console.log("  ✓ F2: trial limit → « Reprendre votre agent » + « Voir votre offre »; max → « Voir votre offre »");

  // ── F3: the trial billing shows what applies to the trial ────────────────
  {
    const NOW = new Date("2026-12-03T10:00:00.000Z");
    const pricing = voxPricing({ catalogue: defaultProductCatalogue() })!;
    const limits = defaultConnectorLimits();
    const billingDeps = (
      status: "trialing" | "active",
      trialTerms?: { minutes: number; days: number },
      loadPricing: VoxBillingDeps["loadPricing"] = async () => pricing,
    ): VoxBillingDeps => {
      const agents = [conn()];
      return {
        ...accountDeps(pageOf(agents, { ok: false, reason: status === "trialing" ? "trial_limit" : "orders_closed" }, status === "trialing")),
        loadAccount: async () => ({ subscriptionStatus: status, trialEndsAt: status === "trialing" ? "2026-12-10T10:00:00.000Z" : null, paidUntil: null, role: "user", site: "vox" }),
        trialSecondsUsed: async () => 0,
        loadPayments: async () => [],
        loadConnectorRows: async () => agents.map((c) => ({ id: c.id, createdAt: new Date(NOW.getTime() - 86_400_000) })),
        loadPricing,
        loadConnectorLimits: async () => limits,
        loadUsage: async () => null,
        supportEmail: null,
        ...(trialTerms ? { trialTerms } : {}),
        now: () => NOW,
      };
    };
    const trialMax = maxConnectors({ subscriptionStatus: "trialing", role: "user", site: "vox" }, limits);
    const paidMax = maxConnectors({ subscriptionStatus: "active", role: "user", site: "vox" }, limits);
    assert.ok(trialMax !== paidMax, "the fixture tells the two limits apart");
    const DAYS = Math.round(TRIAL_DURATION_MS / 86_400_000);
    for (const l of VOX_LOCALES) {
      const I = VOX_MESSAGES[l].Vox.account.billing.included;
      const t = voxT(l);
      const money = (v: number) => norm(formatVoxMoney(v, l));
      const extraLine = norm(`${I.extra} ${I.extraHint} ${t("account.billing.included.perMonth", { price: formatVoxMoney(pricing.extra, l) })}`);
      const planLine = norm(`${I.subscription} ${I.subscriptionHint} ${t("account.billing.included.perMonth", { price: formatVoxMoney(pricing.base, l) })}`);
      const planMinutes = norm(`${I.minutesPlan} ${t("pricing.minutesValue", { minutes: pricing.minutes })}`);
      const trialHtml = wrap(l, await renderBillingPage(l, billingDeps("trialing")));
      assert.ok(trialHtml.includes("data-trial-facts") && trialHtml.includes("data-after-trial"), `${l}: trial → the trial's table, then « ${I.afterTrial} »`);
      const section = (html: string, from: string) => {
        const s = html.slice(html.indexOf(from));
        return norm(text(s.slice(0, s.indexOf("</section>"))));
      };
      // The main part: the trial's facts ONLY, and « Total aujourd'hui : 0 € ».
      const main = section(trialHtml, "data-trial-facts");
      for (const [want, why] of [
        [I.trialTitle, "the trial's title"],
        [`${I.trialLength} ${t("account.billing.included.trialDays", { days: DAYS })}`, "its length (lib/trial)"],
        [norm(`${I.trialMinutes} ${t("account.billing.usage.minutes", { n: TRIAL_MINUTES_INCLUDED })}`), "its minutes (lib/trial)"],
        [`${I.max} ${t("account.billing.included.maxValue", { max: trialMax })}`, "the trial's agent cap (maxConnectors)"],
        [`${I.card} ${I.cardValue}`, "no card"],
        [`${I.totalToday} ${money(0)}`, "the 0 total"],
      ] as const)
        assert.ok(main.includes(want), `${l}: trial table → ${why}: « ${want} » in « ${main} »`);
      for (const [banned, why] of [
        [money(pricing.base), "the plan's price"],
        [I.subscription, "the subscription row"],
        [I.extra, "the extra agent"],
        [I.minutesPlan, "the plan's minutes"],
      ] as const)
        assert.ok(!main.includes(banned), `${l}: trial table → never ${why} (« ${banned} »)`);
      // « Après l'essai »: the plan, its catalogue minutes, the extra agent, the paid limit.
      const after = section(trialHtml, "data-after-trial");
      for (const want of [I.afterTrial, planLine, planMinutes, extraLine, `${I.max} ${t("account.billing.included.maxValue", { max: paidMax })}`])
        assert.ok(after.includes(want), `${l}: « ${want} » under « ${I.afterTrial} »`);
      assert.ok(!after.includes(I.totalToday), `${l}: the 0 total is the trial's, not the plan's`);
      // The WHOLE trial page, the « Après l'essai » panel cut out: nothing reads as a subscription or as due.
      {
        const A = VOX_MESSAGES[l].Vox.account.billing.agents;
        const at = trialHtml.indexOf("data-after-trial");
        const start = trialHtml.lastIndexOf("<div", at);
        const close = "</section></div>";
        const end = trialHtml.indexOf(close, at) + close.length;
        assert.ok(start >= 0 && end > at, `${l}: the « ${I.afterTrial} » panel is located by its data attribute`);
        const rest = norm(text(trialHtml.slice(0, start) + trialHtml.slice(end)));
        assert.ok(!rest.includes(I.afterTrial) && rest.includes(I.totalToday), `${l}: the cut removed exactly the « ${I.afterTrial} » panel`);
        for (const [banned, why] of [
          [money(pricing.base), "the plan's price"],
          [A.total, "a monthly total"],
          [A.included, "« included in the subscription »"],
          [A.head.value, "a « price per month » column"],
        ] as const)
          assert.ok(!rest.includes(banned), `${l}: trial page outside « ${I.afterTrial} » → never ${why} (« ${banned} ») in « ${rest} »`);
        assert.ok(rest.includes(`agent-commandes ${A.includedTrial}`), `${l}: « Vos agents » → « ${A.includedTrial} »`);
        // The page lede speaks of the trial, not of « le prix de vos agents ».
        const BL = VOX_MESSAGES[l].Vox.account.billing;
        assert.ok(rest.includes(BL.ledeTrial) && !rest.includes(BL.lede), `${l}: trial → the lede « ${BL.ledeTrial} », never « ${BL.lede} »`);
      }
      // The trial's facts follow their source (other injected terms).
      const other = section(wrap(l, await renderBillingPage(l, billingDeps("trialing", { minutes: 37, days: 9 }))), "data-trial-facts");
      assert.ok(
        other.includes(`${I.trialLength} ${t("account.billing.included.trialDays", { days: 9 })}`) && other.includes(norm(t("account.billing.usage.minutes", { n: 37 }))),
        `${l}: the trial's facts follow lib/trial's terms`,
      );
      // A paid account: unchanged, one table with the plan, no trial part.
      const paidHtml = wrap(l, await renderBillingPage(l, billingDeps("active")));
      const paid = norm(text(paidHtml));
      {
        const BL = VOX_MESSAGES[l].Vox.account.billing;
        assert.ok(paid.includes(BL.lede) && !paid.includes(BL.ledeTrial), `${l}: paid → the lede unchanged (« ${BL.lede} »)`);
      }
      assert.ok(!paidHtml.includes("data-after-trial") && !paidHtml.includes("data-trial-facts") && !paid.includes(I.afterTrial) && !paid.includes(I.totalToday), `${l}: paid → no trial part`);
      assert.ok(paid.includes(extraLine) && paid.includes(planLine), `${l}: paid → the plan and the extra row stay`);
      // The catalogue unreadable (null, or a loader that throws): the trial's facts and the 0 total still
      // render, « prices unavailable » stands where « Après l'essai » was, and no amount but 0 appears.
      for (const [why, loader] of [
        ["null", async () => null],
        ["throws", async () => Promise.reject(new Error("catalogue down (mock)"))],
      ] as const) {
        const html = wrap(l, await renderBillingPage(l, billingDeps("trialing", undefined, loader)));
        const facts = section(html, "data-trial-facts");
        assert.ok(html.includes("data-trial-facts") && facts.includes(I.trialTitle), `${l}: pricing ${why} → the trial part still renders`);
        assert.ok(facts.includes(`${I.totalToday} ${money(0)}`), `${l}: pricing ${why} → « ${I.totalToday} ${money(0)} »`);
        assert.ok(facts.includes(`${I.max} ${t("account.billing.included.maxValue", { max: trialMax })}`), `${l}: pricing ${why} → the trial's cap`);
        const all = norm(text(html));
        assert.ok(!html.includes("data-after-trial") && !all.includes(I.afterTrial), `${l}: pricing ${why} → no « ${I.afterTrial} »`);
        assert.ok(all.includes(t("pricing.unavailable")), `${l}: pricing ${why} → « ${t("pricing.unavailable")} »`);
        const amounts = all.match(/€\s?\d[\d\s.,]*|\d[\d\s.,]*\s?€/g) ?? [];
        assert.deepEqual([...new Set(amounts.map((a) => a.trim()))], [money(0)], `${l}: pricing ${why} → no € amount but ${money(0)} (${amounts.join(" | ")})`);
      }
    }
    assert.deepEqual(
      ["afterTrial", "trialTitle", "trialLength", "trialMinutes", "card", "cardValue", "totalToday"].map((k) => (VOX_MESSAGES.fr.Vox.account.billing.included as Record<string, string>)[k]),
      ["Après l'essai", "Pendant l'essai", "Durée", "Minutes d'appel", "Carte bancaire", "Sans carte", "Total aujourd'hui"],
    );
    assert.deepEqual(
      ["afterTrial", "trialTitle", "totalToday", "cardValue"].map((k) => (VOX_MESSAGES.en.Vox.account.billing.included as Record<string, string>)[k]),
      ["After the trial", "During the trial", "Total today", "No card"],
    );
    assert.equal(norm(formatVoxMoney(0, "en")), "€0", "EN: the house format (Total today €0)");
    console.log("  ✓ F3: trial billing → the trial's facts + « Total aujourd'hui : 0 € »; the plan under « Après l'essai »");
  }

  // ── F5: « Dernier test » follows a test run on the page ──────────────────
  for (const l of VOX_LOCALES) {
    const t = voxT(l);
    const row = (ok: boolean | null, text: string | null) =>
      text && ok !== null ? t(ok ? "account.agent.lastTestOk" : "account.agent.lastTestFailed", { when: text }) : t("account.agent.noTest");
    const agent = voxAgentOf(conn());
    for (const [answer, expect] of [
      [{ status: 200, body: { ok: true, ms: 812, mode: "lead", budgetMs: 2500, lastTestAt: AT } }, t("account.agent.lastTestOk", { when: AT_TEXT_NY[l] })],
      [{ status: 200, body: { ok: false, reason: "timeout", mode: "lead", budgetMs: 2500, lastTestAt: AT } }, t("account.agent.lastTestFailed", { when: AT_TEXT_NY[l] })],
      [{ status: 429, body: { error: "rate_limited" } }, t("account.agent.noTest")],
    ] as const) {
      const e = createConnectorEditor({ connector: agent, writable: true, fetchImpl: testServer(answer).fetchImpl });
      // Before: what the server rendered (never tested).
      assert.equal(row(e.get().connector.lastTestOk, lastTestRowText(agent.lastTestAt, null, e.get().connector.lastTestAt, l, ACCOUNT_ZONE)), t("account.agent.noTest"));
      await e.runTest(l);
      const c = e.get().connector;
      assert.equal(norm(row(c.lastTestOk, lastTestRowText(agent.lastTestAt, null, c.lastTestAt, l, ACCOUNT_ZONE))), norm(expect), `${l}: after the test → « ${expect} » (no reload)`);
    }
    // Unchanged since the server render → the server's own text.
    assert.equal(lastTestRowText(AT, "server text", AT, l, ACCOUNT_ZONE), "server text");
  }
  console.log("  ✓ F5: « Dernier test » follows a pass / a failure at once, in the account's zone (F4); a refusal leaves it");

  // ── F6: the country, said before the purchase, from the configuration ────
  {
    assert.deepEqual([...CONNECTOR_NUMBER_COUNTRIES], ["IL"], "the configured countries (update the expectations below with them)");
    assert.ok(CONNECTOR_NUMBER_COUNTRIES.includes(WIZARD_COUNTRY), "the wizard's country is a configured one");
    const fr = voxT("fr");
    const en = voxT("en");
    const say = (l: VoxLocale, countries?: string[], prefixes?: Record<string, string>) => {
      const line = numberCountryLine(l, countries, prefixes);
      return line ? (l === "fr" ? fr : en)(line.key, line.values) : null;
    };
    // VP 14/12: the sentence invites a pick from the list (said only where the list is shown, numbers open).
    assert.equal(say("fr"), "Choisissez un numéro israélien (+972) parmi ceux proposés.");
    assert.equal(say("en"), "Pick an Israeli number (+972) from the ones offered.");
    // Several countries: all of them, named per locale.
    assert.equal(say("fr", ["IL", "FR"], { IL: "+972", FR: "+33" }), "Votre numéro sera pris dans l'un de ces pays : Israël (+972) ou France (+33).");
    assert.equal(say("en", ["IL", "FR"], { IL: "+972", FR: "+33" }), "Your number will be taken in one of these countries: Israel (+972) or France (+33).");
    // One country with no phrase yet: its name from Intl, never a blank or another country.
    assert.equal(say("fr", ["FR"], { FR: "+33" }), "Votre numéro sera pris dans ce pays : France (+33).");
    assert.equal(say("fr", []), null);
    // The page: the sentence on the number step BEFORE the offer / the claim; none when numbers are closed.
    for (const l of VOX_LOCALES) {
      const props = { locale: l, allowedPorts: ALLOWED_PORTS, resume: { id: uuid(), name: "agent-commandes", mode: "lead" as const }, supportHref: null, voiceChoice: null };
      const open = wrap(l, h(AgentWizard, { ...props, numbersOpen: true }));
      const sentence = say(l)!;
      const at = text(open).indexOf(sentence);
      assert.ok(at >= 0 && open.includes("data-number-country"), `${l}: « ${sentence} » on the number step`);
      // No number proposed yet in this static render: the list's label is hidden (VP 14/12), so the order is read against the list panel.
      const split = open.indexOf('data-wizard-split="number"');
      assert.ok(split > 0 && open.indexOf("data-number-country") < split, `${l}: said before the offer (the list panel)`);
      const closed = wrap(l, h(AgentWizard, { ...props, numbersOpen: false }));
      assert.ok(!closed.includes("data-number-country"), `${l}: numbers closed → no country sentence`);
    }
    // Never typed in the component.
    const src = readFileSync(path.join(ROOT, "components/vox/AgentWizard.tsx"), "utf8");
    for (const literal of ["+972", "972", "israélien", "Israeli", "Israël", "Israel", '"IL"']) assert.ok(!src.includes(literal), `AgentWizard.tsx never types ${literal}`);
    console.log("  ✓ F6: the number step names the configured country (+ prefix) before the purchase");
  }

  console.log("vox-day-one-findings: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
