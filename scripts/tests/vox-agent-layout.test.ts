// The agent page's PR 4b layout (VP 14/12), fr + en:
//   1. the ULTRAMARINE header: status dot + word, the name as the page's h1,
//      the number in yellow; the dot pulses ONLY for an online agent with a
//      success (a passed test or a reached call); online with no signal yet:
//      a still dot, « Pas encore testé » + « Lancer le test » (an anchor to the
//      last-test card); off / setup_incomplete / unreachable: the state's word
//      and its ONE way forward (unreachable names the address AND the secret);
//      write off → the word alone;
//   2. the switch says « Agent activé » / « Activé » / « Désactivé »; no vox
//      string says « Éteint » / « Allumé » any more;
//   3. no mic in the header any more (VP 16/12: the mic card lives inside the voice module);
//   4. the documentation card: the three existing pages, the contract's own
//      anchor on /aide (which exists);
//   5. the last test: « Dernier test réussi » + the drawn check only with a
//      stored pass; failed / none → their own plain lines;
//   6. the calls card: « Composez le numéro » only for an agent that can
//      answer; never a summary promise; the mic line only with the mic;
//   7. the pure rules (headLine, callsEmptyKey, connectorSuccessSeen, the
//      row's lastCallReached) and the engine's dotPulse (reduced motion →
//      nothing, a missing token → nothing, a live switch cancels / restarts).
// Each sensor is shown to fail on a mutant. Mock data only (+33 1 99 00
// placeholders, agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-agent-layout.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { HELP_CONTRACT_ANCHOR } from "../../app/vox-site/[locale]/aide/start-anchors";
import { voxAgentDocLinks } from "../../app/vox-site/[locale]/compte/agent-tips";
import { PageHead } from "../../components/vox/Section";
import { SAMPLE_AGENT_URL } from "../../lib/sample-agent";
import { agentItselfFailed } from "../../components/vox/test-result";
import { AGENT_TEST_ANCHOR, AgentEditor, callsEmptyKey, headLine, type AgentEditorProps } from "../../components/vox/AgentEditor";
import type { VoxAgent } from "../../components/vox/agents";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { dotPulse } from "../../components/vox/motion/engine";
import * as P from "../../components/vox/motion/plan";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { connectorRowView, type ConnectorRowPick } from "../../lib/connectors/legacy";
import { connectorSuccessSeen } from "../../lib/connectors/state";
import { fakeWindow, MiniDom } from "./lib/vox-mini-dom";
import { tokenBlock } from "./lib/vox-source-rules";
import { voxTestCardTitle } from "../../components/vox/test-card-title";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const TOKENS = tokenBlock(css, ":root");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (l: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null, node))));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/[ \t\n]+/g, " ");
const at = (m: unknown, key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], m) as string;
const M = (l: VoxLocale) => (VOX_MESSAGES[l] as unknown as { Vox: unknown }).Vox;

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

const AGENT: VoxAgent = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "agent-mock",
  derived: false,
  number: "+33199000001",
  numberLine: "own",
  mainNumber: null,
  state: "online",
  pill: "online",
  setupLine: null,
  resume: false,
  unreachable: false,
  mode: "lead",
  enabled: true,
  secretSet: true,
  deletable: true,
  deleteReleasesNumber: false,
  lastCallAt: null,
  lastTestAt: null,
  lastTestOk: null,
};
const AT = "2026-12-01T10:00:00.000Z";
const SEEDS: Record<string, Partial<VoxAgent>> = {
  onlinePassed: { lastTestAt: AT, lastTestOk: true },
  onlineReachedCall: { lastCallAt: AT, lastCallReached: true },
  onlineNoSignal: {},
  off: { state: "off", pill: "off", enabled: false },
  setup: { state: "setup_incomplete", pill: "setup_incomplete", setupLine: "no_secret", secretSet: false },
  unreachable: { state: "unreachable", pill: "unreachable", unreachable: true, lastTestAt: AT, lastTestOk: false },
};
const editor = (l: VoxLocale, seed: Partial<VoxAgent>, over: Partial<AgentEditorProps> = {}) =>
  wrap(
    l,
    h(AgentEditor, {
      locale: l,
      timeZone: "Europe/Paris",
      agent: { ...AGENT, ...seed },
      write: true,
      lastCallText: seed.lastCallAt ? "1 déc. 2026" : null,
      lastTestText: seed.lastTestAt ? "1 déc. 2026" : null,
      savedUrl: "https://agent.example.test/tamara",
      voiceChoice: null,
      docLinks: voxAgentDocLinks(l),
      numbersOpen: true,
      ...over,
    }),
  );
/** The header's own markup (from its opening tag to the first settings panel). */
const head = (html: string) => html.slice(html.indexOf('class="vx-agent-head"'), html.indexOf('<section class="vx-panel"'));
const attr = (html: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(html)?.[1];

// ── 1. the header ────────────────────────────────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const m = M(l);
    const expect: Record<string, { look: string; pulse: "on" | "off"; way: string | null }> = {
      onlinePassed: { look: "online", pulse: "on", way: null },
      onlineReachedCall: { look: "online", pulse: "on", way: null },
      onlineNoSignal: { look: "online", pulse: "off", way: "untested" },
      off: { look: "off", pulse: "off", way: "off" },
      setup: { look: "setup_incomplete", pulse: "off", way: "setup_incomplete" },
      unreachable: { look: "unreachable", pulse: "off", way: "unreachable" },
    };
    for (const [name, seed] of Object.entries(SEEDS)) {
      const html = editor(l, seed);
      const hd = head(html);
      const e = expect[name];
      assert.equal(attr(hd, "data-state"), e.look, `${l} ${name}: state`);
      assert.equal(attr(hd, "data-pulse"), e.pulse, `${l} ${name}: the dot pulses only online + a success`);
      assert.match(hd, /data-ground="accent"/, `${l} ${name}: the ultramarine ground`);
      assert.ok(text(hd).includes(at(m, `kit.pill.${e.look}`)), `${l} ${name}: the state's word`);
      assert.equal(attr(hd, "data-agent-way") ?? null, e.way, `${l} ${name}: the line`);
      assert.match(hd, /<h1 class="vx-agent-head__name">agent-mock<\/h1>/, `${l} ${name}: the name is the h1, in the header`);
      assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${l} ${name}: one h1`);
      assert.match(hd, /<p class="vx-agent-head__number" dir="ltr" data-agent-number="">\+33 1 99 00 00 01<\/p>/, `${l} ${name}: the number in the header`);
      assert.doesNotMatch(html, /class="vx-pill /, `${l} ${name}: the header's word is the only status (no second pill)`);
    }
    // The lines' words.
    const way = (seed: Partial<VoxAgent>) => text(head(editor(l, seed))).trim();
    assert.ok(way(SEEDS.off).includes(at(m, "account.agent.way.off")), `${l}: off's line`);
    assert.ok(way(SEEDS.setup).includes(at(m, "account.agents.setup.no_secret")), `${l}: setup's line, per issue`);
    const unreachable = at(m, "account.agent.way.unreachable");
    assert.ok(way(SEEDS.unreachable).includes(unreachable), `${l}: unreachable's line`);
    // VP 14/12: it ends « puis relancez le test. », then the jump to the test card (as « Lancer le test »).
    assert.match(unreachable, l === "fr" ? /puis relancez le test\.$/ : /then run the test again\.$/, `${l}: the line's end`);
    const unreachableHead = head(editor(l, SEEDS.unreachable));
    assert.ok(text(unreachableHead).includes(at(m, "account.agent.rerunTest")), `${l}: « ${at(m, "account.agent.rerunTest")} »`);
    assert.match(unreachableHead, new RegExp(`href="#${AGENT_TEST_ANCHOR}"`), `${l}: the jump points at the test card`);
    assert.match(unreachable, l === "fr" ? /adresse[\s\S]*secret/ : /address[\s\S]*secret/, `${l}: it names the address AND the secret`);
    assert.equal(at(m, "kit.pill.unreachable"), l === "fr" ? "Agent injoignable" : "Agent unreachable", `${l}: « Agent injoignable », never the short form`);
    const untested = head(editor(l, SEEDS.onlineNoSignal));
    assert.ok(text(untested).includes(at(m, "account.agent.noTest")) && text(untested).includes(at(m, "account.agent.runTest")), `${l}: « Pas encore testé » + « Lancer le test »`);
    assert.match(untested, new RegExp(`href="#${AGENT_TEST_ANCHOR}"`), `${l}: « Lancer le test » points at the test card`);
    assert.match(editor(l, SEEDS.onlineNoSignal), new RegExp(`<section class="vx-panel vx-agent-test" id="${AGENT_TEST_ANCHOR}"`), `${l}: the anchor exists`);
    // Write off: the word alone (an instruction the page cannot act on is not shown).
    for (const seed of [SEEDS.off, SEEDS.setup, SEEDS.unreachable, SEEDS.onlineNoSignal]) {
      const ro = head(editor(l, seed, { write: false }));
      assert.doesNotMatch(ro, /data-agent-way/, `${l}: write off → no way line`);
    }
  }
  // The header's buttons: « Choisir un avatar » and the mic slot (none without it).
  const headButtons = head(editor("fr", SEEDS.onlinePassed)).match(/<button[^>]*>/g) ?? [];
  assert.equal(headButtons.length, 1, "one button in the header without the mic");
  assert.match(headButtons[0], /data-avatar-open/, "it is the avatar's");
  assert.doesNotMatch(head(editor("fr", SEEDS.onlinePassed, { write: false })), /<button/, "write off → none");
  // Mutant: the sensor sees a pulse on a no-signal agent.
  assert.notEqual(attr(head(editor("fr", SEEDS.onlineNoSignal)).replace('data-pulse="off"', 'data-pulse="on"'), "data-pulse"), "off", "mutant: a planted pulse is seen");
  ok("header: state word + dot (pulse only online + success), the name as h1, the number, one way line per state (fr + en), none with write off");
}

// ── 2. the switch's words; « Éteint » / « Allumé » retired ───────────────────
{
  for (const l of VOX_LOCALES) {
    const m = M(l);
    const html = editor(l, SEEDS.onlinePassed);
    const sw = /<button type="button" role="switch"[\s\S]*?<\/button>/.exec(html)?.[0] ?? "";
    assert.equal(text(sw).trim(), at(m, "account.agent.switch"), `${l}: on, the switch reads its label alone: it says the state`);
    assert.match(sw, /aria-checked="true"/);
    assert.equal(at(m, "account.agent.switch"), l === "fr" ? "Agent activé" : "Agent enabled");
    assert.deepEqual([at(m, "account.agent.switchOn"), at(m, "account.agent.switchOff")], l === "fr" ? ["Activé", "Désactivé"] : ["On", "Off"]);
    assert.equal(at(m, "kit.pill.off"), at(m, "account.agent.switchOff"), `${l}: the pill's off word = the switch's`);
    assert.ok(text(editor(l, SEEDS.off)).includes(at(m, "account.agent.switchOff")), `${l}: off reads « ${at(m, "account.agent.switchOff")} »`);
  }
  const RETIRED = /\b(?:é|É)teinte?s?\b|\ballum(?:é|ée|és|ées|ez|er)\b/i;
  const offenders = (tree: unknown, p = ""): string[] =>
    typeof tree === "string" ? (RETIRED.test(tree) ? [p] : []) : tree && typeof tree === "object" ? Object.entries(tree).flatMap(([k, v]) => offenders(v, p ? `${p}.${k}` : k)) : [];
  for (const l of VOX_LOCALES) assert.deepEqual(offenders(M(l)), [], `${l}: no « Éteint » / « Allumé » left in vox`);
  assert.deepEqual(offenders({ a: { b: "Cet agent est éteint. Allumez-le." } }), ["a.b"], "mutant: the old mic error is seen");
  ok("switch: « Agent activé » / « Activé » / « Désactivé » (en On / Off), the pill's off word the same; no « Éteint » / « Allumé » in vox (mutant seen)");
}

// ── 3. the mic test: no longer in the header (VP 16/12: inside the voice module, its capability micTest) ────
{
  for (const l of VOX_LOCALES) {
    const on = editor(l, SEEDS.onlinePassed, { micOn: true, testCardTitle: voxTestCardTitle(l) });
    assert.doesNotMatch(head(on), /data-agent-mic|data-vx-mic|data-mic-unsaved/, `${l}: the header holds no mic, even with the mic on`);
    const offPage = editor(l, SEEDS.onlinePassed);
    assert.doesNotMatch(offPage, /data-agent-mic|data-vx-mic|data-calls-mic/, `${l}: mic off → nothing for the mic`);
  }
  // 25/12: the way down to that card: a link with the card's own title, last in the header, only with the card on the page.
  for (const l of VOX_LOCALES) {
    const LINK = `<p class="vx-agent-head__line" data-agent-live-test=""><a class="vx-lnk vx-agent-head__run" href="#vx-live-test">${voxTestCardTitle(l)}</a></p></div></div>`;
    for (const [name, seed] of Object.entries({ ...SEEDS, noNumber: { number: null, numberLine: "none", state: "setup_incomplete", pill: "setup_incomplete", setupLine: "no_number" } as Partial<VoxAgent> })) {
      const mic = { micOn: true, testCardTitle: voxTestCardTitle(l), ...(name === "noNumber" ? { numberChoice: { ok: true, row: null } } : {}) };
      const hd = head(editor(l, seed, mic));
      assert.equal(hd.split("data-agent-live-test").length, 2, `${l} ${name}: one link to the card`);
      assert.ok(hd.includes(LINK), `${l} ${name}: the card's title, after everything else in the header`);
      if (name === "noNumber") assert.ok(text(hd).includes(at(M(l), "account.agent.numberChoice.choose")), `${l}: control: the block's own action is there, before it`);
      assert.doesNotMatch(editor(l, seed), /data-agent-live-test/, `${l} ${name}: no card → no link`);
    }
  }
  // Presence control: the sensor sees a header mic when one is there.
  assert.match('<div data-agent-head=""><div data-agent-mic=""></div></div>', /data-agent-mic/, "mutant: a header mic is seen");
  ok("mic: no header mic (fr + en), with or without VOX_MIC_TEST; the mic card's home is the voice module");
}

// ── 4. the documentation card ───────────────────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const m = M(l);
    const links = voxAgentDocLinks(l);
    assert.deepEqual(
      links.map((d) => d.href),
      [`/${l}/aide/demarrer`, `/${l}/aide#${HELP_CONTRACT_ANCHOR}`, `/${l}/aide#signature`],
      `${l}: the three existing pages`,
    );
    assert.deepEqual(
      links.map((d) => d.text),
      [at(m, "agentTips.address.start"), at(m, "agentTips.address.contract"), at(m, "help.toc.signature")],
      `${l}: their existing words`,
    );
    const card = /<section class="vx-panel vx-agent-docs"[\s\S]*?<\/section>/.exec(editor(l, SEEDS.onlinePassed))?.[0] ?? "";
    for (const d of links) assert.ok(card.includes(`href="${d.href}"`), `${l}: ${d.href} in the card`);
  }
  // The contract's anchor exists on /aide (and the signature section).
  const help = readFileSync(path.join(ROOT, "app/vox-site/[locale]/aide/HelpContent.tsx"), "utf8");
  assert.match(help, /<div id=\{HELP_CONTRACT_ANCHOR\} className="vx-grid/, "/aide holds the contract's anchor");
  assert.match(help, /<Section id="signature"/, "/aide holds the signature section");
  assert.doesNotMatch(editor("fr", SEEDS.onlinePassed, { docLinks: [] }), /vx-agent-docs/, "no links → no card");
  ok("docs: the three existing pages (start, the contract's own anchor, the signature), existing words, fr + en");
}

// ── 5. the last test ────────────────────────────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const m = M(l);
    const card = (seed: Partial<VoxAgent>) => /<section class="vx-panel vx-agent-test"[\s\S]*?<\/section>/.exec(editor(l, seed))?.[0] ?? "";
    const passedCard = card(SEEDS.onlinePassed);
    assert.ok(text(passedCard).includes(at(m, "account.agent.lastTestOk").replace("{when}", "1 déc. 2026")), `${l}: « Dernier test réussi »`);
    assert.match(passedCard, /<svg class="vx-check"/, `${l}: the drawn check with a stored pass`);
    const failed = card(SEEDS.unreachable);
    assert.ok(text(failed).includes(at(m, "account.agent.lastTestFailed").replace("{when}", "1 déc. 2026")), `${l}: « Dernier test échoué »`);
    assert.doesNotMatch(failed, /vx-check/, `${l}: no check on a failure`);
    const none = card(SEEDS.onlineNoSignal);
    assert.ok(text(none).includes(at(m, "account.agent.noTest")) && !/vx-check/.test(none), `${l}: none → « Pas encore testé », no check`);
  }
  ok("last test: « Dernier test réussi » + the drawn check only with a stored pass; failed / none in their own words (fr + en)");
}

// ── 6. the calls card ───────────────────────────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const m = M(l);
    const card = (seed: Partial<VoxAgent>, over: Partial<AgentEditorProps> = {}) => /<section class="vx-panel vx-agent-calls"[\s\S]*?<\/section>/.exec(editor(l, seed, over))?.[0] ?? "";
    const dial = at(m, "account.agent.callsEmpty.withNumber").split(/[: ]/)[0];
    for (const [name, seed, want] of [
      ["online", SEEDS.onlineNoSignal, "withNumber"],
      ["unreachable", SEEDS.unreachable, "withNumber"],
      ["off", SEEDS.off, "later"],
      ["setup", SEEDS.setup, "later"],
    ] as const) {
      const c = card(seed);
      assert.equal(attr(c, "data-calls-empty"), want, `${l} ${name}: ${want}`);
      if (want === "later") assert.ok(!text(c).includes(dial), `${l} ${name}: never « ${dial} »`);
      assert.match(c, new RegExp(`href="/${l}/compte/appels"`), `${l} ${name}: points to « ${at(m, "account.nav.calls")} »`);
    }
    const noNumber = { ...SEEDS.setup, number: null, numberLine: "none" as const, setupLine: "no_number" as const };
    assert.equal(attr(card(noNumber), "data-calls-empty"), "noNumberOpen", `${l}: no number, numbers open`);
    assert.equal(attr(card(noNumber, { numbersOpen: false }), "data-calls-empty"), "noNumberClosed", `${l}: no number, numbers closed`);
    assert.ok(text(card(noNumber, { micOn: true, testCardTitle: voxTestCardTitle(l) })).includes(at(m, "account.voiceStyle.mic.callsEmpty").replace("{card}", voxTestCardTitle(l))), `${l}: the mic line with the mic`);
    assert.ok(!text(card(noNumber)).includes(at(m, "account.voiceStyle.mic.callsEmpty").replace("{card}", voxTestCardTitle(l))), `${l}: never without it`);
    assert.ok(!text(card(SEEDS.onlineNoSignal, { micOn: true, testCardTitle: voxTestCardTitle(l) })).includes(at(m, "account.voiceStyle.mic.callsEmpty").replace("{card}", voxTestCardTitle(l))), `${l}: not beside a number to dial`);
    // A call made: its date and where it is.
    const seen = card(SEEDS.onlineReachedCall);
    assert.equal(attr(seen, "data-agent-calls"), "some");
    assert.ok(text(seen).includes(at(m, "account.agents.lastCall").replace("{when}", "1 déc. 2026")), `${l}: the last call's date`);
    // No summary promise: a reached call can have none (lib/calls/summary-slot.ts).
    for (const k of ["withNumber", "later", "noNumberOpen", "noNumberClosed", "seen"]) assert.doesNotMatch(at(m, `account.agent.callsEmpty.${k}`), /résumé|summary/i, `${l}: ${k} promises no summary`);
  }
  // Mutants: the rule would dial an off agent / a numberless one.
  assert.equal(callsEmptyKey("off", true, true), "account.agent.callsEmpty.later");
  assert.notEqual(callsEmptyKey("setup_incomplete", true, true), "account.agent.callsEmpty.withNumber");
  assert.equal(callsEmptyKey("online", false, true), "account.agent.callsEmpty.noNumberOpen");
  ok("calls: « Composez le numéro » only online / unreachable (never off / setup), the no-number lines, the mic line only with the mic and no number; no summary promise; « Appels » linked (fr + en)");
}

// ── 6b. the first agent stays (25/12): said where the delete action would be ──
{
  for (const l of VOX_LOCALES) {
    const kept = at(M(l), "account.agent.firstKept");
    const off = at(M(l), "account.agent.firstKeptOff");
    const says = (seed: Partial<VoxAgent>, over: Partial<AgentEditorProps> = {}) => {
      const html = editor(l, seed, over);
      return [text(html).includes(kept), text(html).includes(off), html.includes("data-delete=")];
    };
    assert.deepEqual(says({ deletable: false }), [true, true, false], `${l}: the first agent: why, and the switch`);
    assert.deepEqual(says({ deletable: true }), [false, false, true], `${l}: another agent: its delete action, no sentence`);
    assert.deepEqual(says({ deletable: false }, { write: false }), [true, false, false], `${l}: read-only: no switch to point at`);
    assert.deepEqual(says({ deletable: false, ...SEEDS.off }), [true, false, false], `${l}: already off: nothing to turn off`);
    assert.deepEqual(says({ deletable: false, derived: true }), [false, false, false], `${l}: the derived card is no « first agent »`);
  }
  for (const l of VOX_LOCALES) {
    const own = at(M(l), "account.agent.way.unreachable");
    const demo = at(M(l), "account.agent.way.unreachableDemo").replace(/<[^>]+>/g, "");
    const says = (savedUrl: string) => ((h2) => [h2.includes(own), h2.includes(demo)])(text(head(editor(l, SEEDS.unreachable, { savedUrl }))));
    assert.deepEqual(says(SAMPLE_AGENT_URL), [false, true], `${l}: the demo unreachable: nothing of the customer's to check`);
    const line = head(editor(l, SEEDS.unreachable, { savedUrl: SAMPLE_AGENT_URL }));
    assert.equal(line.split("data-agent-run-test").length - 1, 1, `${l}: one way to the test`);
    assert.ok(!text(line).includes(at(M(l), "account.agent.rerunTest") + " " + at(M(l), "account.agent.rerunTest")), `${l}: said once`);
    assert.deepEqual(says("https://agent.example.test/tamara"), [true, false], `${l}: an own agent: its address and secret`);
  }
  // The demo's sentence: its address or its answer only, never a refusal of ours.
  for (const reason of ["blocked_address", "timeout", "http_status", "bad_shape", "too_large", "network"] as const) assert.equal(agentItselfFailed({ kind: "failed", reason }), true, reason);
  for (const s of [null, "running", "mode_changed", { kind: "ok", ms: 5 }, { kind: "failed", reason: "generic" }, { kind: "refused", refused: "rate_limited" }] as const) assert.equal(agentItselfFailed(s), false, JSON.stringify(s));
  ok("the first agent says why it stays; the demo's own failure is told from our refusals");
}

// ── 7. the pure rules and the dot's pulse ───────────────────────────────────
{
  assert.equal(connectorSuccessSeen({ lastTestOk: true }), true);
  assert.equal(connectorSuccessSeen({ lastTestOk: false, lastCallReached: true }), true);
  assert.equal(connectorSuccessSeen({ lastTestOk: null }), false, "no signal");
  assert.equal(connectorSuccessSeen({ lastTestOk: false, lastCallReached: false }), false);
  assert.deepEqual(headLine("online", { setupLine: null, lastTestAt: null, success: false }), { kind: "untested" });
  assert.equal(headLine("online", { setupLine: null, lastTestAt: AT, success: true }), null);
  assert.deepEqual(headLine("setup_incomplete", { setupLine: null, setupIssue: "unsafe_url", lastTestAt: null, success: false }), { kind: "way", key: "account.agents.setup.unsafe_url" });
  assert.deepEqual(headLine("check", { setupLine: null, lastTestAt: null, success: false }), { kind: "way", key: "account.agents.setup.generic" });
  // The row carries lastCallReached ONLY when a call recorded the outcome (older payloads unchanged).
  const row: ConnectorRowPick = {
    id: "33333333-3333-4333-8333-333333333333",
    name: "row-mock",
    mode: "lead",
    enabled: true,
    lastTestAt: null,
    lastTestOk: null,
    phoneNumber: "+33199000002",
    phoneLabel: null,
    setupIssue: null,
    secretSet: true,
    deleteReleasesNumber: false,
  };
  assert.ok(!("lastCallReached" in connectorRowView(row, null)), "no call → no key");
  assert.ok(!("lastCallReached" in connectorRowView(row, { lastCallAt: new Date(AT), lastOutcome: null })), "a call with no recorded outcome → no key");
  assert.equal(connectorRowView(row, { lastCallAt: new Date(AT), lastOutcome: { at: new Date(AT), ok: true } }).lastCallReached, true);
  assert.equal(connectorRowView(row, { lastCallAt: new Date(AT), lastOutcome: { at: new Date(AT), ok: false } }).lastCallReached, false);

  // dotPulse: the ::after ring on --vx-motion-pulse, looped; reduced motion → none; a live switch cancels / restarts; no token → none.
  const T = P.readMotionTokens((n) => TOKENS[n] ?? "")!;
  const dom = new MiniDom('<body><i data-look="online"></i></body>');
  const dot = dom.all("[data-look]")[0] as unknown as Element;
  const reduced = fakeWindow(dom, { reduced: true, tokens: TOKENS });
  const stopR = dotPulse(reduced.win as unknown as Parameters<typeof dotPulse>[0], dot);
  assert.equal(dom.animations.length, 0, "reduced motion: a still dot");
  stopR();
  assert.equal(reduced.listenerCount(), 0);
  const env = fakeWindow(dom, { reduced: false, tokens: TOKENS });
  const stop = dotPulse(env.win as unknown as Parameters<typeof dotPulse>[0], dot);
  assert.equal(dom.animations.length, 1, "one pulse");
  const a = dom.animations[0];
  assert.equal(a.call.options.duration, T.pulse);
  assert.equal(a.call.options.iterations, Infinity);
  assert.equal(a.call.options.pseudoElement, "::after");
  assert.deepEqual(a.call.frames, P.PULSE_RING);
  assert.deepEqual(P.frameOffenders(a.call.frames), [], "transform / opacity only");
  env.mq.set(true);
  assert.ok(a.cancelled, "reduce, live → cancelled");
  env.mq.set(false);
  assert.equal(dom.animations.filter((x) => !x.cancelled).length, 1, "back → pulses again");
  stop();
  assert.ok(dom.animations.every((x) => x.cancelled), "stop() cancels");
  assert.equal(env.listenerCount(), 0, "stop() removes the listener");
  const noTok = fakeWindow(dom, { reduced: false, tokens: { ...TOKENS, "--vx-motion-pulse": "" } });
  const n = dom.animations.length;
  dotPulse(noTok.win as unknown as Parameters<typeof dotPulse>[0], dot)();
  assert.equal(dom.animations.length, n, "a missing token → still");
  ok("rules: connectorSuccessSeen, headLine, callsEmptyKey, the row's lastCallReached (only with a recorded outcome); dotPulse on the motion token, none under reduced motion");
}

// ── 8. the header's number never wraps; the bare PageHead is no tall band ────
{
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const body = (sheet: string, sel: string) => {
    const i = sheet.indexOf(`${sel} {`);
    assert.ok(i >= 0, `rule ${sel}`);
    return sheet.slice(sheet.indexOf("{", i) + 1, sheet.indexOf("}", i));
  };
  /** What breaks the one-line number: no nowrap, a size that is not the column-relative clamp, no container. */
  const numberOffenders = (sheet: string): string[] => {
    const out: string[] = [];
    const num = body(sheet, ".vx-agent-head__number");
    if (!/white-space: nowrap;/.test(num)) out.push("the number can wrap");
    if (!/font-size: var\(--vx-agent-number-size\);/.test(num)) out.push("the number's size is not the clamp token");
    if (!/container-type: inline-size;/.test(body(sheet, ".vx-agent-head__id"))) out.push("the column is no size container");
    const size = tokenBlock(sheet, ":root")["--vx-agent-number-size"] ?? "";
    const m = /^clamp\(var\(--vx-text-[a-z-]+\), ([\d.]+)cqi, var\(--vx-text-display-number\)\)$/.exec(size);
    if (!m) out.push(`--vx-agent-number-size is not a container-relative clamp: ${size}`);
    // The longest number (+972 XX XXX XXXX = 16 characters) at the display face's widest advance (~0.75 em
    // with the 125 % stretch) must fit the column: 16 × 0.75 × the cqi share ≤ 100 % of the column.
    else if (16 * 0.75 * Number(m[1]) > 100) out.push(`${m[1]}cqi: the longest number overflows its column`);
    return out;
  };
  assert.deepEqual(numberOffenders(noComments), [], "the number: one line, sized to its column");
  assert.ok(numberOffenders(noComments.replace(/(\.vx-agent-head__number \{[^}]*?)white-space: nowrap;/, "$1")).includes("the number can wrap"), "mutant: nowrap dropped");
  assert.ok(numberOffenders(noComments.replace("font-size: var(--vx-agent-number-size);", "font-size: var(--vx-text-display-number);")).length > 0, "mutant: the fixed display size");
  assert.ok(numberOffenders(noComments.replace(/7\.5cqi/, "9cqi")).some((o) => o.includes("overflows")), "mutant: a clamp too large for the column");
  // Every header number is rendered on its own line, left to right.
  assert.match(editor("fr", SEEDS.onlinePassed), /<p class="vx-agent-head__number" dir="ltr"/);

  // The PageHead without a title: no h1 and the bare modifier, whose padding is smaller than the titled head's at every width.
  const bare = renderToStaticMarkup(h(PageHead, { label: "Votre compte" }));
  const titled = renderToStaticMarkup(h(PageHead, { label: "Votre compte", title: "Mes agents" }));
  assert.match(bare, /^<div class="vx-wrap vx-pagehead vx-pagehead--bare">/, "no title → the bare head");
  assert.doesNotMatch(bare, /<h1/, "no title → no h1");
  assert.match(titled, /^<div class="vx-wrap vx-pagehead">/, "a title → the head as before");
  const T = tokenBlock(css, ":root");
  const px = (v: string) => Number(/^(\d+)px$/.exec(T[v.replace(/^var\((--[a-z0-9-]+)\)$/, "$1")] ?? v)?.[1] ?? NaN);
  const bareOffenders = (sheet: string): string[] => {
    const rule = /\.vx-pagehead\.vx-pagehead--bare \{\s*padding-block: (var\(--vx-space-\d+\)) (var\(--vx-space-\d+\));\s*\}/.exec(sheet);
    if (!rule) return ["no bare rule (or not on tokens)"];
    const total = px(rule[1]) + px(rule[2]);
    // the titled head: 36 + 56 px under 900, 56 + 72 px above: the bare one stays under the smaller
    return total < 36 + 56 ? [] : [`the bare head is ${total}px tall in padding: a band`];
  };
  assert.deepEqual(bareOffenders(noComments), [], "the bare head: the eyebrow right above the card");
  assert.ok(bareOffenders(noComments.replace(/\.vx-pagehead\.vx-pagehead--bare \{[^}]*\}/, "")).length > 0, "mutant: the bare rule removed");
  assert.ok(bareOffenders(noComments.replace(/(\.vx-pagehead\.vx-pagehead--bare \{\s*padding-block: )var\(--vx-space-\d+\) var\(--vx-space-\d+\)/, "$1var(--vx-space-12) var(--vx-space-11)")).length > 0, "mutant: a tall bare head");
  // VP 14/12: at 900 px and up the mic block sits on the vertical centre of the name + number block.
  const centre = (sheet: string) => /@media \(min-width: 56\.25rem\) \{\s*\.vx-agent-head \{[^}]*align-items: center;/.test(sheet);
  assert.ok(centre(noComments), "the mic block, vertically centred from 900 px");
  assert.ok(!centre(noComments.replace(/(\.vx-agent-head \{[^}]*?)align-items: center;/, "$1")), "mutant: not centred is seen");
  ok("the header's number: nowrap + a column-relative clamp that fits the longest number (mutants seen); the PageHead without a title: no h1, no tall band (mutants seen)");
}

console.log(`vox-agent-layout: all assertions passed (${passed} groups)`);
