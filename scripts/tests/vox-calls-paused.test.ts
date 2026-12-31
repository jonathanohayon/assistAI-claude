// The vox pages while the account's calls are refused (walk-through 25/12: « En ligne » and « Composez le numéro » on an
// agent nobody could reach). The state comes from the calls' own gate; every agent the customer left on says « En pause »
// on the list, its page and the side menu; the reason is said once above the list; accepted again → back by itself.
// Also « Numéro inclus », said only when true. Mock data only, no database, no network.
//   npx tsx scripts/tests/vox-calls-paused.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { loadVoxShellAgents } from "../../app/vox-site/[locale]/compte/shell-source";
import { numberPromise } from "../../components/vox/agents";
import { NUMBER_GATE_REFUSALS } from "../../lib/connectors/number-cost-kind";
import { TEST_CARD_MESSAGES } from "../../components/voice-module/test-messages";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { accountCallsPaused } from "../../lib/calls-paused";
import { CALLS_PAUSED_CAUSES, type CallsPausedCause } from "../../lib/calls-paused-kind";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { TRIAL_SECONDS_LIMIT } from "../../lib/trial";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const wrap = (l: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null, node))));

let n = 0;
const conn = (over: Partial<ConnectorView> = {}): ConnectorView => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  name: "atelier",
  numberE164: "+33100000001",
  numberLabel: "LABEL",
  mode: "lead",
  enabled: true,
  derived: false,
  state: "online",
  lastCallAt: null,
  lastTestAt: "2026-12-04T10:00:00.000Z",
  lastTestOk: true,
  secretSet: true,
  deletable: true,
  deleteReleasesNumber: true,
  ...over,
});
const pageOf = (connectors: ConnectorView[], inTrial = true, canAdd: ConnectorsPageView["canAdd"] = { ok: true, price: null }): ConnectorsPageView => ({
  connectors,
  limits: { max: inTrial ? 2 : 5, used: connectors.length, inTrial },
  canAdd,
  legacyConversion: { willConvert: false, numberE164: null },
});
const ENV = { CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry" };
const deps = (page: ConnectorsPageView, cause: CallsPausedCause | null, over: Partial<VoxAccountDeps> = {}): VoxAccountDeps => ({
  userId: async () => "user-mock",
  isAdmin: async () => false,
  loadPage: async () => page,
  loadCallsPaused: async () => cause,
  env: ENV,
  ...over,
});

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. The calls' own gate decides ───────────────────────────────────────
  {
    const NOW = new Date("2026-12-25T12:00:00.000Z");
    const DAY = 86_400_000;
    const user = { id: "u", subscriptionStatus: "trialing", trialEndsAt: new Date(NOW.getTime() + DAY), role: null, trialRestartedAt: null, paidUntil: null, site: "vox" };
    const ask = (over: object, seconds = 0) => accountCallsPaused("u", { loadUser: async () => ({ ...user, ...over }), countSeconds: async () => seconds }, NOW);
    assert.equal(await ask({}), null, "a running trial: calls taken");
    assert.equal(await ask({ trialEndsAt: new Date(NOW.getTime() - 1) }), "trial");
    assert.equal(await ask({ subscriptionStatus: "trial_paused" }), "trial");
    assert.equal(await ask({}, TRIAL_SECONDS_LIMIT), "minutes");
    assert.equal(await ask({ subscriptionStatus: "active" }, TRIAL_SECONDS_LIMIT * 9), null, "a paid account: never on minutes");
    assert.equal(await ask({ subscriptionStatus: "expired", paidUntil: new Date(NOW.getTime() - DAY) }), null, "in its grace days: calls taken");
    assert.equal(await ask({ subscriptionStatus: "expired", paidUntil: new Date(NOW.getTime() - 9 * DAY) }), "expired");
    assert.equal(await ask({ subscriptionStatus: "trial_paused", role: "admin" }), null, "an admin never runs out");
    assert.equal(await accountCallsPaused("u", { loadUser: async () => null, countSeconds: async () => 0 }, NOW), null, "no such account");
    const src = readFileSync(path.resolve(__dirname, "../../lib/calls-paused.ts"), "utf8");
    assert.match(src, /inboundTrialRefusal\(user, now/, "the gate itself, not a copy");
    console.log("  ✓ the state follows the calls' own gate: trial over, minutes, expired past its grace; admin and paid untouched");
  }

  for (const l of VOX_LOCALES) {
    const V = (voxMessages(l) as unknown as { Vox: { kit: { pill: Record<string, string> }; account: { agents: Record<string, string> & { callsPaused: Record<string, string>; number: Record<string, string>; unreachableByRole: Record<string, string>; setup: Record<string, string> }; agent: Record<string, string> & { callsPaused: Record<string, string> }; trialReused: Record<string, string>; trialDeferred: Record<string, string> } } }).Vox;
    const A = V.account.agents;
    const on = conn({ name: "allume" });
    const down = conn({ name: "injoignable", state: "unreachable" });
    const off = conn({ name: "eteint", state: "off", enabled: false });
    const bare = conn({ name: "sans-numero", numberE164: null });
    const page = pageOf([on, down, off, bare]);
    const list = async (d: VoxAccountDeps) => wrap(l, await renderAgentsPage(l, d));
    const agent = async (c: ConnectorView, d: VoxAccountDeps) => wrap(l, await renderAgentPage(l, c.id, d));
    const card = (html: string, name: string) => html.split('<li class="vx-agent"').find((x) => x.includes(`>${name}</a>`))!.split("</li>")[0];

    for (const cause of CALLS_PAUSED_CAUSES) {
      const html = await list(deps(page, cause));
      // ── 2. The list ──
      assert.equal(html.split(esc(A.callsPaused[cause])).length - 1, 1, `${l} ${cause}: the reason, once`);
      assert.ok(html.indexOf(esc(A.callsPaused[cause])) < html.indexOf('class="vx-agents"'), `${l} ${cause}: above the cards`);
      assert.equal(html.split(">" + esc(A.seePlan) + "<").length - 1, 1, `${l} ${cause}: one link to the offer`);
      for (const name of ["allume", "injoignable", "sans-numero"]) assert.ok(card(html, name).includes(esc(A.paused)) && card(html, name).includes('data-pill="paused"'), `${l} ${cause}: ${name} → paused`);
      assert.ok(card(html, "eteint").includes(esc(V.kit.pill.off)) && !card(html, "eteint").includes(esc(A.paused)), `${l} ${cause}: switched off by the customer → stays off`);
      assert.ok(!html.includes(esc(V.kit.pill.online)) && !html.includes(esc(V.kit.pill.unreachable)), `${l} ${cause}: nobody online or unreachable`);
      assert.ok(!html.includes(esc(A.unreachableByRole.lead)) && !html.includes(esc(A.setup.no_number)) && !html.includes("data-resume"), `${l} ${cause}: no promise that Tamara answers, no way that would be refused`);

      // ── 3. The agent's page ──
      const one = await agent(on, deps(page, cause));
      assert.ok(one.includes(esc(V.account.agent.callsPaused[cause])) && one.includes(`<span>${esc(A.paused)}</span>`), `${l} ${cause}: the page's state and reason`);
      assert.ok(!one.includes("data-calls-empty") && !one.includes(`<span>${esc(V.kit.pill.online)}</span>`), `${l} ${cause}: no « call the number »`);
      assert.ok(one.includes(`href="/${l}/compte/facturation"`), `${l} ${cause}: the way to the offer`);
      const had = await agent(on, deps(pageOf([{ ...on, lastCallAt: "2026-12-20T10:00:00.000Z" }]), cause));
      assert.ok(had.includes('data-agent-calls="some"'), `${l} ${cause}: its past calls are still shown`);
      const cut = await agent(off, deps(page, cause));
      assert.ok(cut.includes(`<span>${esc(V.kit.pill.off)}</span>`) && cut.includes(esc(V.account.agent.callsPaused[cause])), `${l} ${cause}: switched off → its word stays, the reason is said (switching it on would not help)`);

      // ── 4. The side menu ──
      const rail = await loadVoxShellAgents(l, deps(page, cause));
      assert.deepEqual(rail.map((a) => a.stateLabel), [A.paused, A.paused, V.kit.pill.off, A.paused], `${l} ${cause}: the side menu says the same`);
      assert.ok(rail.every((a) => a.state === "off"));

      // ── 5. No agent at all: nothing new ──
      assert.ok(!(await list(deps(pageOf([]), cause))).includes("data-calls-paused"), `${l} ${cause}: no agent → no « your agents »`);
      // The unfinished agent is not offered either (its number would answer nobody).
      const wizard = async (c: CallsPausedCause | null) => wrap(l, await renderWizardPage(l, deps(pageOf([bare]), c), null));
      assert.ok((await wizard(null)).includes("data-unfinished") && !(await wizard(cause)).includes("data-unfinished"), `${l} ${cause}: no « continue with this agent »`);

      // 25/12, point 23: step 3 says the agent can be tried at the microphone first, only when that test would be served
      // and a number can be chosen afterwards. The card is quoted by its own title.
      const MIC = { ...ENV, VOX_MIC_TEST: "on" };
      const step3 = async (c: CallsPausedCause | null, over: Partial<VoxAccountDeps> = {}) => wrap(l, await renderWizardPage(l, deps(pageOf([bare]), c, { env: MIC, ...over }), bare.id));
      const W = VOX_MESSAGES[l].Vox.account.wizard.number;
      const line = /<div class="vx-wizard__talk" data-mic-first="">([\s\S]*?)<\/div>/.exec(await step3(null))?.[1] ?? "";
      assert.ok(line.includes(`<a class="vx-btn vx-btn--secondary" href="/${l}/compte/agents/${bare.id}#vx-live-test"`), `${l}: a button to this agent's page, at the card: ${line}`);
      assert.ok(line.includes(`>${esc(W.talkFirst)}</a>`) && line.includes(`>${esc(W.talkFirstNote)}</p>`), `${l}: its words`);
      const before = await step3(null);
      assert.ok(before.indexOf("data-mic-first") < before.indexOf('data-wizard-split="number"'), `${l}: above the number card`);
      assert.ok(!wrap(l, await renderWizardPage(l, deps(pageOf([{ ...bare, enabled: false }]), null, { env: MIC }), bare.id)).includes("data-mic-first"), `${l}: switched off → the test would be refused → not offered`);
      assert.ok(!(await step3(cause)).includes("data-mic-first"), `${l} ${cause}: the test would be refused → not said`);
      assert.ok(!(await step3(null, { env: ENV })).includes("data-mic-first"), `${l}: no microphone test on this site → not said`);
      assert.ok(!(await step3(null, { env: { ...MIC, CONNECTOR_NUMBERS: "" } })).includes("data-mic-first"), `${l}: no number to choose → not said`);
      assert.ok(!(await step3(null, { loadNumberStanding: async () => ({ cost: null, refusal: NUMBER_GATE_REFUSALS[0] }) })).includes("data-mic-first"), `${l}: a number would be refused → not said`);
    }

    // The list's card of an agent without a number: the microphone first, then the number; « it already answers » only
    // when its last test passed; nothing of it where the test would be refused.
    {
      const MIC = { ...ENV, VOX_MIC_TEST: "on" };
      const passed = { ...bare, secretSet: true, lastTestAt: "2026-12-20T10:00:00.000Z", lastTestOk: true };
      const A2 = VOX_MESSAGES[l].Vox.account.agents;
      const at = async (c: ConnectorView, over: Partial<VoxAccountDeps> = {}, cause: CallsPausedCause | null = null) => {
        const html = card(await list(deps(pageOf([c]), cause, { env: MIC, ...over })), "sans-numero");
        return { talk: html.indexOf("data-talk"), resume: html.indexOf("data-resume"), answers: html.includes(esc(A2.answersByMic)), old: html.includes(esc(A2.setup.no_number)), html };
      };
      const ok = await at(passed);
      assert.ok(ok.talk > 0 && ok.resume > ok.talk && ok.answers && !ok.old, `${l}: talk, then the number; it already answers`);
      assert.ok(ok.html.includes(`href="/${l}/compte/agents/${bare.id}#vx-live-test"`) && ok.html.includes(`>${TEST_CARD_MESSAGES[l].title}</a>`), `${l}: the card's own title, at the card`);
      for (const [why, c] of [["never tested", { ...passed, lastTestAt: null, lastTestOk: null }], ["its last test failed", { ...passed, lastTestOk: false }], ["no secret", { ...passed, secretSet: false }]] as const) {
        const r = await at(c);
        assert.ok(r.talk > 0 && !r.answers && r.old, `${l} ${why}: it can be talked to, nothing says it answers`);
      }
      for (const [why, r] of [["switched off", await at({ ...passed, enabled: false })], ["no microphone test", await at(passed, { env: ENV })], ["read only", await at(passed, { env: { ...MIC, CONNECTORS_WRITE: "" } })], ...(await Promise.all(CALLS_PAUSED_CAUSES.map(async (k) => [k, await at(passed, {}, k)] as const)))] as const)
        assert.ok(r.talk < 0 && !r.answers, `${l} ${why}: not offered, not said`);
      const own = card(await list(deps(pageOf([on]), null, { env: MIC })), "allume");
      assert.ok(!own.includes("data-talk"), `${l}: an agent with its number: unchanged`);
    }

    // Deleting a trial's agent uses its one number up for good: the dialog says so, only when the number really goes.
    {
      const more = esc(V.account.agent.releasedTrial);
      assert.ok((await agent(on, deps(page, null))).includes(more), `${l}: a trial, the number is released → said`);
      assert.ok(!(await agent(on, deps(pageOf([on], false), null))).includes(more), `${l}: a paid account → not said`);
      assert.ok(!(await agent(on, deps(pageOf([{ ...on, deleteReleasesNumber: false }]), null))).includes(more), `${l}: the number stays on the account → not said`);
    }

    // ── 6. Accepted again → the normal state, with nothing to do ──
    {
      let cause: CallsPausedCause | null = "trial";
      const d = deps(page, null, { loadCallsPaused: async () => cause });
      assert.ok((await list(d)).includes("data-calls-paused"));
      cause = null;
      const back = await list(d);
      assert.ok(!back.includes("data-calls-paused") && card(back, "allume").includes(esc(V.kit.pill.online)) && card(back, "injoignable").includes(esc(V.kit.pill.unreachable)), `${l}: the list is back`);
      assert.ok((await agent(on, d)).includes(`<span>${esc(V.kit.pill.online)}</span>`), `${l}: the page is back`);
      assert.equal((await loadVoxShellAgents(l, d))[0].stateLabel, V.kit.pill.online, `${l}: the side menu is back`);
      assert.equal(await list(d), await list(deps(page, null, { loadCallsPaused: undefined })), `${l}: exactly the page of an account never refused`);
      // Not readable → nothing changes from before.
      for (const bad of [async () => Promise.reject(new Error("db down")), async () => "autre" as never]) assert.equal(await list(deps(page, null, { loadCallsPaused: bad })), back, `${l}: not read → as before`);
    }

    // ── 7. A returning or a deferred account keeps its own line, alone ──
    {
      const reused = deps(page, "trial", { loadTrialState: async () => ({ paused: true, reused: true }) });
      const deferred = deps(page, "trial", { loadTrialState: async () => ({ paused: true, reused: false, deferred: { cause: "key_missing" } }) });
      for (const [d, own] of [[reused, V.account.trialReused.line], [deferred, V.account.trialDeferred.lineNoContact]] as const) {
        const html = await list(d);
        assert.ok(!html.includes("data-calls-paused") && card(html, "allume").includes(esc(A.paused)), `${l}: paused cards, no « your trial is over »`);
        assert.ok((await agent(on, d)).includes(esc(own)), `${l}: the page says that account's own line`);
      }
    }

    // ── 8. « Numéro inclus », only when it is ──
    {
      const line = async (inTrial: boolean, cause: CallsPausedCause | null, refusal: "number_entitlement_trial_used" | "account_inactive" | "number_entitlement_none" | null, cs = [on]) =>
        list(deps(pageOf(cs, inTrial), cause, { loadNumberStanding: async () => ({ cost: null, refusal }) }));
      const says = (html: string) => [A.addIncluded, A.number.used, A.number.over].filter((x) => html.includes(`>${esc(x)}<`));
      for (const cs of [[on], []]) {
        assert.deepEqual(says(await line(true, null, null, cs)), [A.addIncluded], `${l}: a trial whose number is free`);
        assert.deepEqual(says(await line(true, null, "number_entitlement_trial_used", cs)), [A.number.used], `${l}: the trial's number is used`);
        assert.deepEqual(says(await line(true, "trial", "account_inactive", cs)), cs.length ? [A.number.over] : [], `${l}: the trial is over (the empty list says it in its own words)`);
        // The minutes used up: the claim's gate does not look at them (refusal null), and « Numéro inclus » under « vos agents ne prennent plus d'appels » would contradict it.
        assert.deepEqual(says(await line(true, "minutes", null, cs)), [], `${l}: minutes used up → no number line`);
        assert.deepEqual(says(await line(true, "minutes", "number_entitlement_trial_used", cs)), cs.length ? [A.number.used] : [], `${l}: minutes and number both used (the empty list says its own reason)`);
        assert.deepEqual(says(await line(false, "expired", "account_inactive", cs)), [], `${l}: expired → no number line`);
        assert.deepEqual(says(await line(false, null, "number_entitlement_none", cs)), [A.addIncluded], `${l}: a paid account: as before`);
      }
      assert.equal(numberPromise({ inTrial: true, callsPaused: "trial", refusal: "account_inactive", ownLine: true }), "none", "a returning account: its own line speaks");
    }
  }
  // ── 9. No agent at all: invited only when it leads somewhere ──
  for (const l of VOX_LOCALES) {
    const M = voxMessages(l) as unknown as { Vox: { account: { agents: { add: string; empty: Record<string, string> & { paused: Record<string, string> } } } } };
    const E = M.Vox.account.agents.empty;
    const WRITE = l === "fr" ? "Écrivez-nous pour poursuivre." : "Write to us to continue.";
    const empty = async (cause: CallsPausedCause | null, refusal: "number_entitlement_trial_used" | "account_inactive" | null, env: Record<string, string> = {}) =>
      wrap(l, await renderAgentsPage(l, deps(pageOf([]), cause, { env: { ...ENV, ...env }, loadNumberStanding: async () => ({ cost: null, refusal }) })));
    const invites = (html: string) => html.includes(`href="/${l}/compte/agents/nouveau"`) || [E.body, E.bodyNoNumbers, E.bodyClosed, E.bodyNumberUsed].some((x) => html.includes(esc(x)));
    const used = await empty(null, "number_entitlement_trial_used");
    assert.ok(used.includes(esc(E.bodyNumberUsed)) && !used.includes(esc(E.body)) && used.includes(`href="/${l}/compte/agents/nouveau"`), `${l}: trial running, number used → a voice, no number promised`);
    assert.ok((await empty(null, null)).includes(esc(E.body)), `${l}: a new trial: as before`);
    for (const cause of CALLS_PAUSED_CAUSES) {
      const alone = await empty(cause, "account_inactive");
      assert.ok(alone.includes(esc(E.paused[cause])) && !invites(alone) && !alone.includes(WRITE), `${l} ${cause}: the reason alone, no invitation, no contact → no « write to us »`);
      assert.ok((await empty(cause, "account_inactive", { VOX_SUPPORT_EMAIL: "aide@example.test" })).includes(WRITE), `${l} ${cause}: a contact → « write to us »`);
      const open = await empty(cause, "account_inactive", { VOX_SUPPORT_EMAIL: "aide@example.test", PRODUCT_ORDERS: "on" });
      assert.ok(!open.includes(WRITE) && open.includes(`href="/${l}/compte/facturation"`), `${l} ${cause}: payment open → the offer`);
    }
  }
  console.log("  ✓ list, agent page and side menu: « En pause », one reason, one link; off stays off; no agent → nothing new; back by itself");
  console.log("  ✓ « Numéro inclus » only when the claim's own gate says so");
  console.log("vox-calls-paused: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
