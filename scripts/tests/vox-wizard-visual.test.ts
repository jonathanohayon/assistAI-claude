// The wizard's visual pass (direction C, PR 3):
//   1. the number list (Task B, #650's shape): at most OFFER_MAX_NUMBERS
//      choice rows (radio semantics, each number LTR), the picked one in the
//      summary card; « Voir d'autres numéros » asks the store for the next
//      offer (every shown number excluded); the offer token reaches the claim
//      byte for byte; purchase_failed refreshes the list EXACTLY like
//      number_taken but says its OWN sentence (nothing was charged); the closed sentence under numbersOpen=false, the list
//      path under true;
//   2. a label and its « i » on ONE inline row (LabelTip), a key column wide
//      enough for it from 900 px, the « i » never a flex item that may wrap;
//   3. every page-level panel of the wizard is the kit card (.vx-panel),
//      the claimed number included, and step 1's contract code blocks come
//      from the contract facts (a changed fact changes the text).
// Mock data only (+33 1 00 00 00 0x placeholders, agent.example.test), no
// DB, no network.
// Run with:  npx tsx scripts/tests/vox-wizard-visual.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { agentTipFacts, voxAgentTips, voxWizardContract } from "../../app/vox-site/[locale]/compte/agent-tips";
import { AgentWizard, type AgentWizardProps } from "../../components/vox/AgentWizard";
import { ClaimNotice } from "../../components/vox/ClaimNotice";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { NumberList, NumberSummary, type NumberListProps } from "../../components/vox/NumberList";
import { Card } from "../../components/vox/Panel";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ClaimRefusal } from "../../lib/connectors/client/wizard-requests";
import { createWizard, type WizardInput } from "../../lib/connectors/client/wizard-store";
import { OFFER_MAX_NUMBERS } from "../../lib/connectors/offer-limits";
import { OFFER_MAX_NUMBERS as SERVER_OFFER_MAX } from "../../lib/connectors/offer-token";
import { formatPhone } from "../../lib/format-phone";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const W = (l: VoxLocale) => voxMessages(l).Vox.account!.wizard;

// Mock numbers: the +33 1 00 00 00 0x placeholders (never a real line).
const NUM = (k: number) => `+3310000000${k}`;
const SEVEN = [1, 2, 3, 4, 5, 6, 7].map(NUM);
const NEXT = [6, 7, 8, 9, 0].map(NUM);
const CONNECTOR = { id: "11111111-1111-4111-8111-111111111111", name: "agent-mock", mode: "lead" as const };
// A token with every character a signed token may carry: it must reach the claim byte for byte.
const TOKEN_A = "eyJ2IjoxLCJ1IjoibW9jayJ9.c2lnLW1vY2s_-~.x==";
const TOKEN_B = "eyJ2IjoxfQ.b3RoZXI";

/** The « nothing was charged » statement, as each locale words it (matched inside the message, never the whole sentence). */
const NOTHING_CHARGED: Record<VoxLocale, RegExp> = { fr: /rien n'a été factur/i, en: /nothing was charged/i } as Record<VoxLocale, RegExp>;
const own = (l: VoxLocale) => W(l).number.claim.purchase_failed;

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

/** Every element of a tree, depth first (props.children followed; components are NOT called). */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...elements(el.props.children as ReactNode)];
}

// ── A fake server: propose / claim, scripted ──────────────────────────────────
type Call = { url: string; method: string; body: Record<string, unknown> | undefined };
type Answer = { status: number; body: unknown };
function fakeServer(propose: (i: number) => Answer, claim: (c: Call, i: number) => Answer) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const c: Call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const isPropose = url.startsWith("/api/dashboard/connectors/numbers/propose");
    const i = calls.filter((x) => x.url.startsWith("/api/dashboard/connectors/numbers/propose") === isPropose).length - 1;
    const a = isPropose ? propose(i) : claim(c, i);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return {
    fetchImpl,
    proposals: () => calls.filter((c) => c.url.startsWith("/api/dashboard/connectors/numbers/propose")),
    claims: () => calls.filter((c) => c.url === "/api/dashboard/connectors/numbers/claim"),
  };
}
const LISTS = [SEVEN.slice(0, 5), NEXT];
const TOKENS = [TOKEN_A, TOKEN_B];
const proposeLists = (i: number): Answer => ({ status: 200, body: { numbers: (LISTS[i] ?? []).map((e164) => ({ e164 })), number: LISTS[i]?.[0] ? { e164: LISTS[i][0] } : null, offerToken: TOKENS[i] ?? null } });
let keys = 0;
const input = (f: ReturnType<typeof fakeServer>, over: Partial<WizardInput> = {}): WizardInput => ({
  writable: true,
  numbersOpen: true,
  allowedPorts: ALLOWED_PORTS,
  voiceIds: [],
  fetchImpl: f.fetchImpl,
  newKey: () => `key-${++keys}`,
  retryDelayMs: 0,
  resume: CONNECTOR,
  ...over,
});

const listProps = (over: Partial<NumberListProps> = {}): NumberListProps => ({
  name: "w-number",
  labelledBy: "w-numbers-label",
  offers: SEVEN,
  value: SEVEN[0],
  disabled: false,
  onChoose: () => {},
  canMore: true,
  moreBusy: false,
  onMore: () => {},
  moreLabel: W("fr").number.another,
  ...over,
});

async function main() {
  // ── 1. the number list ──────────────────────────────────────────────────────
  {
    assert.equal(OFFER_MAX_NUMBERS, SERVER_OFFER_MAX, "the list's cap is the server's (one constant)");
    assert.equal(OFFER_MAX_NUMBERS, 5);
    for (const l of VOX_LOCALES) {
      // Seven offered (more than the API ever sends): five rows, radio semantics, LTR numbers.
      const html = wrap(l, h(NumberList, listProps({ moreLabel: W(l).number.another })));
      assert.equal(count(html, /role="radiogroup"/g), 1, `${l}: one radio group`);
      assert.equal(count(html, /<input type="radio"/g), OFFER_MAX_NUMBERS, `${l}: at most ${OFFER_MAX_NUMBERS} radios`);
      assert.equal(count(html, /class="vx-voices__row"/g), OFFER_MAX_NUMBERS, `${l}: the kit's choice rows`);
      assert.equal(count(html, /class="vx-numbers__num" dir="ltr"/g), OFFER_MAX_NUMBERS, `${l}: every number LTR`);
      assert.ok(!html.includes(formatPhone(SEVEN[5])), `${l}: the sixth number is not drawn`);
      assert.equal(count(html, /checked=""/g), 1, `${l}: exactly one picked`);
      const picked = /<input type="radio"[^>]*checked=""[^>]*>/.exec(html)?.[0] ?? "";
      assert.ok(picked.includes(`value="${SEVEN[0]}"`), `${l}: the picked one is the store's offer (${picked})`);
      assert.match(html, /aria-labelledby="w-numbers-label"/, `${l}: the group is named by its row label`);
      assert.ok(decode(html).includes(W(l).number.another), `${l}: « ${W(l).number.another} »`);
      assert.equal(count(html, /data-another/g), 1);
      // The words asked for, fr + en.
      assert.equal(W(l).number.another, l === "fr" ? "Voir d'autres numéros" : "See other numbers");
      // None offered: no group, the « Voir d'autres » still there (unless closed by canMore).
      const empty = wrap(l, h(NumberList, listProps({ offers: [], value: null })));
      assert.equal(count(empty, /role="radiogroup"/g), 0, `${l}: no list without numbers`);
      const blocked = wrap(l, h(NumberList, listProps({ canMore: false })));
      assert.equal(count(blocked, /data-another/g), 0, `${l}: blocked → no « Voir d'autres »`);
    }
    // Presence: a list of 6 rows would be caught by the same count (the sensor sees the rows).
    assert.equal(count(Array.from({ length: 6 }, () => '<div class="vx-voices__row"').join(""), /class="vx-voices__row"/g), 6);
    ok("list: ≤ 5 choice rows (radio, one checked, numbers dir=ltr), « Voir d'autres numéros » / « See other numbers », fr + en");

    // The controls hand the clicks back: a radio → onChoose(its number), « Voir d'autres » → onMore.
    const chosen: string[] = [];
    let more = 0;
    const tree = elements(NumberList(listProps({ onChoose: (e) => chosen.push(e), onMore: () => more++ })));
    const radios = tree.filter((e) => e.type === "input" && e.props.type === "radio");
    assert.equal(radios.length, OFFER_MAX_NUMBERS);
    (radios[3].props.onChange as () => void)();
    assert.deepEqual(chosen, [SEVEN[3]], "a radio picks its own number");
    const moreBtn = tree.find((e) => e.props["data-another"] !== undefined);
    assert.ok(moreBtn, "the « Voir d'autres » control");
    (moreBtn.props.onClick as () => void)();
    assert.equal(more, 1, "« Voir d'autres » calls onMore");
    ok("list controls: a radio → onChoose(that number); « Voir d'autres » → onMore");
  }

  // ── the store behind it: next offer, the token untouched ────────────────────
  {
    const f = fakeServer(proposeLists, (c) => ({ status: 201, body: { e164: c.body!.e164 } }));
    const w = createWizard(input(f));
    await w.propose();
    let s = w.get().number;
    assert.deepEqual([s.offers, s.offer, s.offerToken], [LISTS[0], LISTS[0][0], TOKEN_A], "the first offer");
    // « Voir d'autres numéros » wired as the wizard wires it (onMore = the store's propose).
    const tree = elements(NumberList(listProps({ offers: s.offers, value: s.offer, onMore: () => void w.propose() })));
    (tree.find((e) => e.props["data-another"] !== undefined)!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 10));
    s = w.get().number;
    assert.equal(f.proposals().length, 2, "« Voir d'autres » requested the next offer");
    assert.equal(new URL(f.proposals()[1].url, "http://x").searchParams.get("exclude"), LISTS[0].join(","), "every shown number excluded");
    assert.deepEqual([s.offers, s.offerToken], [NEXT, TOKEN_B], "the rows are the next offer, with its own token");
    const html = wrap("fr", h(NumberList, listProps({ offers: s.offers, value: s.offer })));
    for (const e of NEXT) assert.match(html, new RegExp(`value="\\${e}"`), `row ${e} drawn`);
    for (const e of LISTS[0]) assert.doesNotMatch(html, new RegExp(`value="\\${e}"`), `old row ${e} gone`);
    // Pick the third, take it: the claim carries THAT number and the token byte for byte.
    w.chooseOffer(NEXT[2]);
    await w.claim();
    const body = f.claims()[0].body!;
    assert.equal(body.e164, NEXT[2]);
    assert.equal(body.offerToken, TOKEN_B, "the offer token reaches the claim unchanged");
    assert.equal(JSON.stringify(body.offerToken), JSON.stringify(TOKEN_B));
    // Presence: a token altered on the way would fail the same comparison.
    assert.notEqual(TOKEN_B.replace("b3", "B3"), body.offerToken);
    ok("store: « Voir d'autres » → the next offer (shown excluded, rows swapped); the picked number + the token reach the claim unchanged");
  }

  // ── purchase_failed: number_taken's list refresh, its OWN sentence ─────────
  {
    const after = async (error: string, status: number) => {
      const f = fakeServer(proposeLists, () => ({ status, body: { error } }));
      const w = createWizard(input(f));
      await w.propose();
      w.chooseOffer(LISTS[0][1]);
      await w.claim();
      const s = w.get().number;
      return { offers: s.offers, offer: s.offer, offerState: s.offerState, token: s.offerToken, blocked: s.blocked, claims: f.claims().length, proposals: f.proposals().length, error: s.claimError };
    };
    const failed = await after("purchase_failed", 502);
    const taken = await after("number_taken", 409);
    assert.deepEqual(failed.offers, LISTS[0].filter((e) => e !== LISTS[0][1]), "purchase_failed: that number dropped from the list");
    const { error: e1, ...f1 } = failed;
    const { error: e2, ...t1 } = taken;
    assert.deepEqual(f1, t1, "purchase_failed refreshes the list exactly like number_taken");
    assert.deepEqual([e1, e2], ["purchase_failed", "number_taken"]);
    // The claim line as ClaimNotice draws it. `sentenceOf` models the wizard's mapping from refusal to the
    // line it draws (identity = today; the mutant below maps purchase_failed to number_taken).
    const lineOf = (l: VoxLocale, claimError: ClaimRefusal, sentenceOf: (k: ClaimRefusal) => ClaimRefusal = (k) => k) =>
      decode(wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: sentenceOf(claimError), supportEmail: null, supportUrl: null })))
        .replace(/<section[^>]*class="vx-toasts"[^>]*><\/section>/, "")
        .replace(/<[^>]+>/g, "")
        .trim();
    /** The checker: purchase_failed says its own sentence, not number_taken's, and that sentence says nothing was charged. */
    const offenders = (l: VoxLocale, sentenceOf?: (k: ClaimRefusal) => ClaimRefusal): string[] => {
      const out: string[] = [];
      const failedLine = lineOf(l, "purchase_failed", sentenceOf);
      const takenLine = lineOf(l, "number_taken", sentenceOf);
      const own = W(l).number.claim.purchase_failed;
      if (failedLine !== own) out.push(`${l}: purchase_failed shows « ${failedLine} », not its own « ${own} »`);
      if (failedLine === takenLine) out.push(`${l}: purchase_failed shows number_taken's sentence`);
      if (!NOTHING_CHARGED[l].test(failedLine)) out.push(`${l}: purchase_failed does not say nothing was charged`);
      return out;
    };
    for (const l of VOX_LOCALES) {
      assert.deepEqual(offenders(l), [], `${l}: purchase_failed's own sentence`);
      assert.ok(own(l) && own(l) !== W(l).number.claim.number_taken, `${l}: two distinct sentences in the messages`);
      // Mutant: an alias mapping purchase_failed to number_taken (the sentence a taken number gets) → caught.
      const aliased = offenders(l, (k) => (k === "purchase_failed" ? "number_taken" : k));
      assert.ok(aliased.length >= 2, `${l}: the alias mutant is caught (${aliased.join(" | ")})`);
    }
    ok("purchase_failed: number_taken's list refresh (number dropped, next offered) but its OWN sentence, distinct, saying nothing was charged (fr + en); an alias to number_taken is caught");
  }

  // ── numbersOpen: the closed sentence / the list path ────────────────────────
  {
    for (const l of VOX_LOCALES) {
      const props = (numbersOpen: boolean): AgentWizardProps => ({ locale: l, numbersOpen, allowedPorts: ALLOWED_PORTS, resume: CONNECTOR, supportEmail: null, supportUrl: null, voiceChoice: null });
      const closed = decode(wrap(l, h(AgentWizard, props(false))));
      assert.match(closed, /data-numbers="off"/, `${l}: closed → the neutral line`);
      assert.ok(closed.includes(W(l).number.off), `${l}: the closed sentence`);
      assert.doesNotMatch(closed, /data-wizard-split="number"|data-another|data-number-list|data-claim\b/, `${l}: closed → no list, no control`);
      const open = decode(wrap(l, h(AgentWizard, props(true))));
      assert.doesNotMatch(open, /data-numbers="off"/, `${l}: open → no closed line`);
      assert.ok(!open.includes(W(l).number.off), `${l}: open → not the closed sentence`);
      assert.match(open, /data-wizard-split="number"/, `${l}: open → the list panel`);
      // No proposal yet (static render): « Voir d'autres numéros » is there, the list's label is not (VP 14/12: only above drawn rows).
      assert.ok(open.includes(W(l).number.another), `${l}: open → « ${W(l).number.another} »`);
      assert.ok(!open.includes(W(l).number.offer), `${l}: open, no row drawn → no « ${W(l).number.offer} » label`);
    }
    // The page reads the switch through connectorNumbersOpen only (no new switch).
    const src = readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/wizard-source.ts"), "utf8");
    assert.match(src, /numbersOpen: connectorNumbersOpen\(isAdmin, env\)/);
    ok("numbersOpen=false → the closed sentence, no list; true → the list panel (fr + en); read via connectorNumbersOpen");
  }

  // ── the summary card ────────────────────────────────────────────────────────
  {
    let took = 0;
    const html = wrap("en", h(NumberSummary, { title: W("en").number.picked, e164: NUM(3), canTake: true, taking: false, onTake: () => took++, takeLabel: W("en").number.take }));
    assert.match(html, /^<section class="vx-panel vx-numsum"/, "the kit card");
    assert.match(html, /<span class="vx-numsum__num" dir="ltr" data-offer="true">/, "the picked number, LTR");
    assert.match(html, /data-vx-bars=""/, "voice bars");
    assert.match(html, /data-claim="true"/, "the take button");
    const tree = elements(NumberSummary({ title: "t", e164: NUM(3), canTake: true, taking: false, onTake: () => took++, takeLabel: "x" }));
    (tree.find((e) => e.props["data-claim"] !== undefined)!.props.onClick as () => void)();
    assert.equal(took, 1);
    const cant = wrap("en", h(NumberSummary, { title: "t", e164: NUM(3), canTake: false, taking: false, onTake: () => {}, takeLabel: "x" }));
    assert.doesNotMatch(cant, /data-claim/, "canTake=false → no take button");
    ok("summary card: the kit card, the picked number LTR, voice bars, « Prendre ce numéro » → onTake");
  }

  // ── 2. a label and its « i » on one inline row ──────────────────────────────
  {
    /** Each « i » of the markup: is it inside a .vx-labeltip whose text part holds its label? */
    const tipOffenders = (html: string, topics: readonly string[]): string[] => {
      const out: string[] = [];
      for (const topic of topics) {
        const re = new RegExp(`<span class="vx-labeltip" data-labeltip=""><span class="vx-labeltip__text">(?:(?!</span>).)+</span><span class="vx-infotip"[^>]*data-infotip="${topic}"`);
        if (!re.test(html)) out.push(`${topic}: its « i » is not in one row with its label`);
      }
      return out;
    };
    for (const l of VOX_LOCALES) {
      const html = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips: voxAgentTips(l) }));
      assert.deepEqual(tipOffenders(html, ["address", "role"]), [], `${l}: label + « i » rows`);
      assert.match(html, /<span class="vx-labeltip__text"><label for="[^"]+-url">/, `${l}: the address label in the row`);
      // Presence: the old markup (label and « i » siblings in the dt) is caught.
      const old = html.replace(/<span class="vx-labeltip" data-labeltip=""><span class="vx-labeltip__text">((?:(?!<\/span>).)+)<\/span>/g, "$1");
      assert.equal(tipOffenders(old, ["address", "role"]).length, 2, `${l}: the sensor catches a loose « i »`);
    }
    // The CSS: one inline flex row that never wraps the « i » off its label, and a key column for both from 900 px.
    const rule = (sel: string) => {
      const i = css.indexOf(`${sel} {`);
      assert.ok(i >= 0, `rule ${sel}`);
      return css.slice(i, css.indexOf("}", i));
    };
    assert.match(rule(".vx-labeltip"), /display: inline-flex;/);
    assert.doesNotMatch(rule(".vx-labeltip"), /flex-wrap: wrap/, "the row never wraps the « i » alone");
    assert.match(rule(".vx-labeltip .vx-infotip"), /flex: none;/, "the « i » keeps its size beside the label");
    assert.match(rule(".vx-labeltip__text"), /min-width: 0;/, "the label's words wrap inside their own box");
    const at = css.indexOf(".vx-wizard .vx-panel__row {");
    assert.ok(at >= 0, "the wizard's key column rule");
    assert.match(css.slice(at), /^\.vx-wizard \.vx-panel__row \{\s*grid-template-columns: 216px minmax\(0, 1fr\);/, "216 px key column");
    assert.match(css.slice(css.lastIndexOf("@media", at), at), /^@media \(min-width: 56\.25rem\) \{/, "from 900 px only");
    ok("label + « i »: one inline row (LabelTip) for address + role, fr + en; CSS inline-flex, no wrap, « i » flex none; 216 px key column from 900 px");
  }

  // ── 3. every page-level panel is the kit card ───────────────────────────────
  {
    for (const l of VOX_LOCALES) {
      const contract = voxWizardContract(l);
      const html = decode(wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips: voxAgentTips(l), contract })));
      // The page-level box: the step's panel, the kit card; beside it, the kit's two code blocks (no box of their own).
      const sections = html.match(/<section class="[^"]*"/g) ?? [];
      assert.equal(sections.length, 1, `${l}: step 1 holds one panel (${sections.join(" | ")})`);
      for (const s of sections) assert.match(s, /class="vx-panel(?: [a-z_-]+)?"/, `${l}: ${s} is the kit card`);
      const aside = html.slice(html.indexOf("data-wizard-contract"));
      for (const title of [W(l).details.sendsTitle, W(l).details.repliesTitle])
        assert.ok(aside.includes(`<pre class="vx-code" dir="ltr" tabindex="0" role="region" aria-label="${title}">`), `${l}: the code block « ${title} »`);
      assert.ok(html.includes(contract.sends.code) && html.includes(contract.replies.code), `${l}: the two samples`);
      // The demo agent chosen (the first choice when it is offered): no code, their column kept so that no field moves.
      const demo = decode(wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips: voxAgentTips(l), contract, sampleAgent: true })));
      assert.match(demo, /value="demo"[^>]*checked|checked[^>]*value="demo"/, `${l}: the demo is the first choice`);
      assert.match(demo, /data-wizard-contract=""><\/div>/, `${l}: the demo shows no code`);
      // « Connecter mon agent »: what opens on the switch (the address, its help) is under the choice, never above the form.
      const src = readFileSync(new URL("../../components/vox/AgentWizard.tsx", import.meta.url), "utf8");
      assert.ok(src.includes("{choice ? null : addressIntro}") && src.indexOf("{choice ? addressIntro : null}") > src.indexOf("<AgentChoice value={choice}"), "the address's sentences open under the choice");
      // Without the contract (another caller): the form alone, no split.
      const alone = wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null }));
      assert.doesNotMatch(alone, /data-wizard-contract/);
    }
    // The samples come from the facts: a changed fact changes them.
    const base = voxWizardContract("en");
    assert.ok(base.sends.code.startsWith(`${agentTipFacts.method} ${agentTipFacts.exampleUrl}`), "method + the example address");
    assert.ok(base.replies.code.startsWith(`${agentTipFacts.okStatus} {"${agentTipFacts.responseField}":`), "status + the answer field");
    const moved = voxWizardContract("en", { ...agentTipFacts, method: "PUT", responseField: "reply_mock", okStatus: 299, exampleUrl: "https://moved.example.test/x" });
    assert.ok(moved.sends.code.startsWith("PUT https://moved.example.test/x"), "a changed method / address changes the sample");
    assert.ok(moved.replies.code.startsWith('299 {"reply_mock":'), "a changed status / field changes the sample");
    // The claimed number: the kit card (Card), never the old bordered box.
    const claimed = wrap("fr", h(Card, { title: "t", className: "vx-wizard__done", "data-claimed": "" }, "x"));
    assert.match(claimed, /^<section class="vx-panel vx-wizard__done" aria-labelledby="[^"]+" data-claimed="">/);
    const AW = readFileSync(path.join(ROOT, "components/vox/AgentWizard.tsx"), "utf8");
    assert.match(AW, /<Card title=\{t\("account\.wizard\.number\.claimed"\)\} className="vx-wizard__done" data-claimed="">/, "the claimed state is drawn as a Card");
    // CSS: the wizard's own boxes add no border, radius or shadow of their own (the kit card carries them).
    for (const sel of [".vx-wizard__done", ".vx-wizard__split", ".vx-wizard__main", ".vx-wizard__aside", ".vx-numsum__line"]) {
      const i = css.indexOf(`  ${sel} {`);
      assert.ok(i >= 0, `rule ${sel}`);
      const body = css.slice(i, css.indexOf("}", i));
      assert.doesNotMatch(body, /border|box-shadow|background/, `${sel}: no border / radius / shadow / ground of its own`);
    }
    assert.match(css, /\.vx-panel \{[^}]*border-radius: var\(--vx-radius-card\);[^}]*box-shadow: var\(--vx-shadow-card\);/, "the kit card");
    ok("panels: step 1's panel is .vx-panel, beside it the kit's two code blocks (fr + en); the samples follow the facts; the claimed number is a Card; no wizard box draws its own edge");
  }

  console.log(`vox-wizard-visual: all assertions passed (${passed} groups)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
