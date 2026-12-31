// 25/12: a first-time customer's way to the live test. Mock data only, no database, no network.
//   1. the empty list names the demo agent, only where the set-up can be opened;
//   2. the set-up says the number is part of the trial, only on the server's word, with calls served;
//   3. the last step's link opens the agent's page AT the live test card, and the keyboard's place goes there.
//   npx tsx scripts/tests/vox-newcomer-path.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { TestCard } from "../../components/voice-module/TestCard";
import { focusAnchor, goToAnchor } from "../../components/vox/anchor-focus";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VOX_LIVE_TEST_ANCHOR } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { CallsPausedCause } from "../../lib/calls-paused-kind";
import type { NumberStanding } from "../../lib/connectors/number-cost-kind";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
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

const SAID = {
  fr: { demo: "Pas encore d'agent ? ", link: "Commencez avec notre agent de démo.", trial: "Trois étapes : le choix de l'agent, un test, puis son numéro, compris dans votre essai." },
  en: { demo: "No agent yet? ", link: "Start with our demo agent.", trial: "Three steps: choosing the agent, a test, then its number, included in your trial." },
} as const;

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    // ── 1. The empty list ──
    const list = async (d: VoxAccountDeps) => wrap(l, await renderAgentsPage(l, d));
    const line = `<p class="vx-note" data-start-demo="">${esc(SAID[l].demo)}<a class="vx-lnk" href="/${l}/compte/agents/nouveau">${esc(SAID[l].link)}</a></p>`;
    assert.ok((await list(deps(pageOf([]), null))).includes(line), `${l}: no agent yet → the demo, linked to the set-up`);
    const not: [string, VoxAccountDeps][] = [
      ["an agent already", deps(pageOf([conn()]), null)],
      ["the trial is over", deps(pageOf([]), "trial")],
      ["the minutes are used up", deps(pageOf([]), "minutes")],
      ["writes closed", deps(pageOf([]), null, { env: { ...ENV, CONNECTORS_WRITE: "" } })],
      ["no agent may be added", deps(pageOf([], true, { ok: false, reason: "trial_limit" } as ConnectorsPageView["canAdd"]), null)],
    ];
    for (const [why, d] of not) assert.ok(!(await list(d)).includes("data-start-demo"), `${l}: ${why} → not said`);

    // ── 2. The set-up's first sentence ──
    const today = (voxMessages(l) as unknown as { Vox: { account: { wizard: { lede: string } } } }).Vox.account.wizard.lede;
    const setup = async (standing: NumberStanding | Error, cause: CallsPausedCause | null = null, env = ENV) => {
      const html = wrap(l, await renderWizardPage(l, deps(pageOf([]), cause, { env, loadNumberStanding: async () => { if (standing instanceof Error) throw standing; return standing; } }), null));
      return [html.includes(esc(SAID[l].trial)), html.includes(esc(today))];
    };
    const TRIAL = [true, false];
    const TODAY = [false, true];
    assert.deepEqual(await setup({ cost: "trial", refusal: null }), TRIAL, `${l}: the trial's number can be taken → said`);
    assert.deepEqual(await setup({ cost: "plan", refusal: null }), TODAY, `${l}: a paid plan → today's sentence`);
    assert.deepEqual(await setup({ cost: null, refusal: "number_entitlement_trial_used" }), TODAY, `${l}: the trial's number is used`);
    assert.deepEqual(await setup({ cost: "trial", refusal: "number_entitlement_trial_used" }), TODAY, `${l}: a refusal wins over the cost`);
    assert.deepEqual(await setup({ cost: null, refusal: null }), TODAY, `${l}: not known`);
    assert.deepEqual(await setup(new Error("db down")), TODAY, `${l}: not readable`);
    assert.deepEqual(await setup({ cost: "trial", refusal: null }, "minutes"), TODAY, `${l}: calls refused`);
    assert.deepEqual(await setup({ cost: "trial", refusal: null }, null, { ...ENV, CONNECTOR_NUMBERS: "" }), TODAY, `${l}: numbers not open`);

    // ── 3. The link and the card it opens at ──
    const bare = conn({ numberE164: null });
    const step3 = wrap(l, await renderWizardPage(l, deps(pageOf([bare]), null, { env: { ...ENV, VOX_MIC_TEST: "on" } as typeof ENV }), bare.id));
    const mic = /data-mic-first="">([\s\S]*?)<\/div>/.exec(step3)?.[1] ?? "";
    assert.ok(mic.includes(`href="/${l}/compte/agents/${bare.id}#${VOX_LIVE_TEST_ANCHOR}"`), `${l}: the link names the card`);
    const card = (anchor?: string) => renderToStaticMarkup(h(TestCard, { locale: l, startTest: async () => Promise.reject(new Error("unused")), ...(anchor ? { anchor } : {}) }));
    const open = /<section[^>]*>/.exec(card(VOX_LIVE_TEST_ANCHOR))![0];
    const title = /aria-labelledby="([^"]+)"/.exec(open)?.[1];
    assert.ok(open.includes(`id="${VOX_LIVE_TEST_ANCHOR}"`) && open.includes('tabindex="-1"'), `${l}: the card can take the keyboard's place`);
    assert.ok(title && card(VOX_LIVE_TEST_ANCHOR).includes(`<h3 id="${title}"`), `${l}: and is announced by its own title`);
    assert.ok(!/ (id|tabindex|aria-labelledby)=/.test(/<section[^>]*>/.exec(card())![0]), `${l}: no anchor asked (reception) → the card as before`);
  }

  // ── 4. The move itself ──
  const did: string[] = [];
  const el = { scrollIntoView: () => void did.push("scroll"), focus: (o?: FocusOptions) => void did.push(`focus ${o?.preventScroll}`) };
  const at = (hash: string, there = true) => {
    const location = { hash, pathname: "/fr/compte/agents/a", search: "?x=1" };
    const replaceState = (_: null, __: string, url: string) => {
      did.push(url);
      location.hash = "";
    };
    return { location, history: { replaceState }, document: { getElementById: (id: string) => (there && id === VOX_LIVE_TEST_ANCHOR ? el : null) } };
  };
  assert.equal(focusAnchor(at(""), VOX_LIVE_TEST_ANCHOR), false);
  assert.equal(focusAnchor(at("#vx-agent-test"), VOX_LIVE_TEST_ANCHOR), false);
  assert.equal(focusAnchor(at(`#${VOX_LIVE_TEST_ANCHOR}`, false), VOX_LIVE_TEST_ANCHOR), false, "no card on this page → nothing");
  assert.deepEqual(did, [], "any other way in leaves the page alone");
  const arrival = at(`#${VOX_LIVE_TEST_ANCHOR}`);
  assert.equal(focusAnchor(arrival, VOX_LIVE_TEST_ANCHOR), true);
  assert.deepEqual(did, ["scroll", "focus true", "/fr/compte/agents/a?x=1"]);
  assert.equal(focusAnchor(arrival, VOX_LIVE_TEST_ANCHOR), false, "the card drawn again on the same page → it stays where the customer is");
  // The agent's page's own link: no fragment needed, it works each time it is pressed, and the address is left alone.
  did.length = 0;
  const { document: page } = at("");
  assert.deepEqual([goToAnchor(page, VOX_LIVE_TEST_ANCHOR), goToAnchor(page, VOX_LIVE_TEST_ANCHOR)], [true, true]);
  assert.deepEqual(did, ["scroll", "focus true", "scroll", "focus true"]);
  assert.equal(goToAnchor(at("", false).document, VOX_LIVE_TEST_ANCHOR), false, "no card → the link stays a plain link");
  console.log("vox-newcomer-path: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
