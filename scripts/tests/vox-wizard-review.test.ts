// The wizard's review changes (VP 14/12), each with a planted mutant that the
// same checker must catch:
//   A. the number list's EMPTY and ERROR states: no « Numéros proposés » label
//      without a drawn row; the status sentence BEFORE the button; after a
//      failed search the button says « Réessayer » / "Try again", the empty
//      state keeps « Voir d'autres numéros »;
//   B. the country sentence invites a pick (« Choisissez un numéro israélien
//      (+972) parmi ceux proposés. »), only where the list is shown; the +972
//      stays a placeholder from the configuration; the closed sentence is
//      unchanged;
//   C. step 2's hierarchy: « Tester » primary before a successful test,
//      « Continuer vers le numéro » primary after one;
//   D. ONE wizard width on every step from 900 px (the stepper never moves
//      sideways), no new breakpoint;
//   E. ONE cost line under « Prendre ce numéro », its kind decided on the
//      server from the claim gate's own facts; no line where the state is
//      unclear or the claim would be refused.
// Mock data only (+33 1 00 00 00 0x placeholders, agent.example.test), no
// DB, no network.
// Run with:  npx tsx scripts/tests/vox-wizard-review.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { wizardNumberCost } from "../../app/vox-site/[locale]/compte/wizard-source";
import { AgentWizard, testStepVariants, type AgentWizardProps } from "../../components/vox/AgentWizard";
import { buttonClass } from "../../components/vox/Button";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { NumberList, NumberSummary, numberListLook, type NumberListProps } from "../../components/vox/NumberList";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createWizard, wizardTestSucceeded, type NumberState, type WizardInput } from "../../lib/connectors/client/wizard-store";
import { numberCostKind } from "../../lib/connectors/number-cost";
import { NUMBER_COST_KINDS, type NumberCostKind } from "../../lib/connectors/number-cost-kind";
import { numberEntitlementRefusal, type NumberEntitlementAccount } from "../../lib/connectors/number-entitlement";
import { COUNTRY_E164_PREFIX } from "../../lib/connectors/numbers-switch";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const css = read("app/vox-site/vox.css");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const W = (l: VoxLocale) => voxMessages(l).Vox.account!.wizard;

// Mock numbers: the +33 1 00 00 00 0x placeholders (never a real line).
const NUM = (k: number) => `+3310000000${k}`;
const FIVE = [1, 2, 3, 4, 5].map(NUM);
const CONNECTOR = { id: "11111111-1111-4111-8111-111111111111", name: "agent-mock", mode: "lead" as const };
const AT = "2026-12-14T09:00:00.000Z";

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// ── A fake server: propose and test, scripted (no claim is made here) ─────────
type Answer = { status: number; body: unknown };
function fakeFetch(propose: Answer, test: Answer = { status: 200, body: { ok: true, ms: 420, mode: "lead", budgetMs: 4000, lastTestAt: AT } }) {
  return async (url: string) => {
    const a = url.startsWith("/api/dashboard/connectors/numbers/propose") ? propose : url.endsWith("/test") ? test : { status: 500, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
}
let keys = 0;
const input = (fetchImpl: WizardInput["fetchImpl"], over: Partial<WizardInput> = {}): WizardInput => ({
  writable: true,
  numbersOpen: true,
  allowedPorts: ALLOWED_PORTS,
  voiceIds: [],
  fetchImpl,
  newKey: () => `key-${++keys}`,
  retryDelayMs: 0,
  resume: CONNECTOR,
  ...over,
});
const LIST: Answer = { status: 200, body: { numbers: FIVE.map((e164) => ({ e164 })), number: { e164: FIVE[0] }, offerToken: "tok-mock" } };
const EMPTY: Answer = { status: 200, body: { numbers: [], number: null, offerToken: null } };
const ERROR: Answer = { status: 502, body: { error: "search_failed" } };
const LIMITED: Answer = { status: 429, body: { error: "rate_limited" } };

/** The store's number state after one proposal answered `a`. */
async function numberAfter(a: Answer): Promise<NumberState> {
  const w = createWizard(input(fakeFetch(a)));
  await w.propose();
  return w.get().number;
}

const listProps = (over: Partial<NumberListProps> = {}): NumberListProps => ({
  name: "w-number",
  labelledBy: "w-numbers-label",
  offers: [],
  value: null,
  disabled: false,
  onChoose: () => {},
  canMore: true,
  moreBusy: false,
  onMore: () => {},
  moreLabel: "more-mock",
  ...over,
});

/** A CSS rule's body (the first `sel {` from `from`). */
function ruleAt(src: string, sel: string, from = 0): { at: number; body: string } | null {
  const at = src.indexOf(`${sel} {`, from);
  return at < 0 ? null : { at, body: src.slice(at, src.indexOf("}", at)) };
}

async function main() {
  // ── A. the list's empty and error states ───────────────────────────────────
  {
    type Look = ReturnType<typeof numberListLook>;
    const states = {
      list: await numberAfter(LIST),
      empty: await numberAfter(EMPTY),
      error: await numberAfter(ERROR),
      limited: await numberAfter(LIMITED),
    };
    assert.deepEqual([states.list.offerState, states.empty.offerState, states.error.offerState], ["ready", "none", "refused"], "the store's three states");
    const WANT: Record<keyof typeof states, Look> = {
      list: { labelShown: true, statusKey: null, moreKey: "another" },
      empty: { labelShown: false, statusKey: "none", moreKey: "another" },
      error: { labelShown: false, statusKey: "propose.search_failed", moreKey: "retry" },
      limited: { labelShown: false, statusKey: "propose.rate_limited", moreKey: "retry" },
    };
    const offenders = (look: (n: NumberState) => Look): string[] =>
      (Object.keys(WANT) as (keyof typeof states)[]).flatMap((k) => {
        const got = look(states[k]);
        return JSON.stringify(got) === JSON.stringify(WANT[k]) ? [] : [`${k}: ${JSON.stringify(got)} ≠ ${JSON.stringify(WANT[k])}`];
      });
    assert.deepEqual(offenders(numberListLook), [], "the look per state");
    // Mutants: the label always drawn; the error button left as « Voir d'autres numéros ».
    assert.ok(offenders((n) => ({ ...numberListLook(n), labelShown: true })).length >= 3, "a label drawn without rows is caught");
    assert.ok(offenders((n) => ({ ...numberListLook(n), moreKey: "another" })).length >= 2, "an error button kept as « Voir d'autres » is caught");
    for (const l of VOX_LOCALES) {
      assert.equal(W(l).number.retry, l === "fr" ? "Réessayer" : "Try again", `${l}: the retry words`);
      assert.equal(W(l).number.another, l === "fr" ? "Voir d'autres numéros" : "See other numbers", `${l}: the empty state's words, unchanged`);
    }
    // The order: rows, then the status sentence, then the button (empty / error: sentence then button).
    const order = (html: string) => ({ row: html.indexOf("data-number-row"), status: html.indexOf("data-status-mock"), button: html.indexOf("data-another") });
    const status = h("p", { "data-status-mock": "" }, "status-mock");
    const empty = order(renderToStaticMarkup(h(NumberList, listProps({ status }))));
    assert.ok(empty.row < 0 && empty.status >= 0 && empty.status < empty.button, `empty: the sentence before the button (${JSON.stringify(empty)})`);
    const full = order(renderToStaticMarkup(h(NumberList, listProps({ offers: FIVE, value: FIVE[0], status }))));
    assert.ok(full.row >= 0 && full.row < full.status && full.status < full.button, `list: rows, sentence, button (${JSON.stringify(full)})`);
    // Presence: the old order (status after the button) fails the same comparison.
    const old = renderToStaticMarkup(h("div", null, h(NumberList, listProps()), status));
    const o = order(old);
    assert.ok(!(o.status < o.button), "the old order (sentence after the button) is caught");
    // The page: a resumed agent before any proposal (no row) draws no label; the row is marked unlabelled.
    for (const l of VOX_LOCALES) {
      const html = decode(wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: CONNECTOR, supportEmail: null, supportUrl: null, voiceChoice: null })));
      assert.ok(!html.includes(W(l).number.offer), `${l}: no « ${W(l).number.offer} » without a row`);
      assert.match(html, /<div class="vx-panel__row" data-unlabelled="">/, `${l}: the row is marked unlabelled`);
    }
    const AW = read("components/vox/AgentWizard.tsx");
    assert.match(AW, /const look = numberListLook\(n\);/);
    assert.match(AW, /moreLabel=\{t\(`account\.wizard\.number\.\$\{look\.moreKey\}`\)\}/, "the button's words follow the look");
    assert.match(AW, /status=\{proposeStatus\}/, "the status sentence is drawn inside the list, before the button");
    // CSS: the unlabelled row has no key column and no dt.
    assert.match(ruleAt(css, ".vx-wizard .vx-panel__row[data-unlabelled]")?.body ?? "", /grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(ruleAt(css, ".vx-wizard .vx-panel__row[data-unlabelled] > dt")?.body ?? "", /display: none;/);
    ok("A: empty / error → no label, the sentence before the button; error → « Réessayer » / « Try again », empty → « Voir d'autres numéros »; mutants caught");
  }

  // ── B. the country sentence ───────────────────────────────────────────────
  {
    const WANT: Record<VoxLocale, string> = {
      fr: `Choisissez un numéro israélien (${COUNTRY_E164_PREFIX.IL}) parmi ceux proposés.`,
      en: `Pick an Israeli number (${COUNTRY_E164_PREFIX.IL}) from the ones offered.`,
    } as Record<VoxLocale, string>;
    assert.equal(COUNTRY_E164_PREFIX.IL, "+972", "the configured prefix");
    for (const l of VOX_LOCALES) {
      // The prefix stays a placeholder: never typed in the copy.
      assert.match(W(l).number.country, /\{prefix\}/, `${l}: {prefix} placeholder`);
      assert.ok(!W(l).number.country.includes("972"), `${l}: no typed prefix`);
      const props = (numbersOpen: boolean): AgentWizardProps => ({ locale: l, numbersOpen, allowedPorts: ALLOWED_PORTS, resume: CONNECTOR, supportEmail: null, supportUrl: null, voiceChoice: null });
      const open = decode(wrap(l, h(AgentWizard, props(true))));
      assert.ok(open.includes(`data-number-country="true">${WANT[l]}</p>`), `${l}: « ${WANT[l]} » where the list is shown`);
      const closed = decode(wrap(l, h(AgentWizard, props(false))));
      assert.ok(!closed.includes(WANT[l]) && !closed.includes("data-number-country"), `${l}: closed → no country sentence`);
      // The closed path's own sentence, unchanged.
      const OFF = l === "fr" ? "Les numéros ouvrent bientôt. Votre agent est enregistré : vous lui attribuerez son numéro depuis Mes agents." : "Numbers open soon. Your agent is saved: you will give it its number from My agents.";
      assert.equal(W(l).number.off, OFF, `${l}: the closed sentence unchanged`);
      assert.ok(closed.includes(OFF), `${l}: the closed sentence drawn`);
      // Presence: the old sentence is not the new one.
      assert.notEqual(WANT[l], l === "fr" ? "Un numéro israélien (+972) vous sera attribué." : "An Israeli number (+972) will be assigned to you.");
    }
    ok("B: « Choisissez un numéro israélien (+972) parmi ceux proposés. » / « Pick an Israeli number (+972) from the ones offered. » only with the list; {prefix} stays a placeholder; the closed sentence unchanged");
  }

  // ── C. step 2's hierarchy ────────────────────────────────────────────────
  {
    const table = (v: typeof testStepVariants): string[] => {
      const out: string[] = [];
      if (JSON.stringify(v(false)) !== JSON.stringify({ run: "primary", next: "secondary" })) out.push(`before: ${JSON.stringify(v(false))}`);
      if (JSON.stringify(v(true)) !== JSON.stringify({ run: "secondary", next: "primary" })) out.push(`after: ${JSON.stringify(v(true))}`);
      return out;
    };
    assert.deepEqual(table(testStepVariants), []);
    assert.equal(table(() => ({ run: "secondary", next: "primary" })).length, 1, "the old fixed hierarchy is caught (before)");
    assert.equal(table(() => ({ run: "primary", next: "secondary" })).length, 1, "a hierarchy that never swaps is caught (after)");
    assert.match(buttonClass(testStepVariants(false).run, "sm"), /\bvx-btn--primary\b/, "« Tester » before: the kit's primary class");
    assert.match(buttonClass(testStepVariants(true).next), /\bvx-btn--primary\b/, "« Continuer » after: the kit's primary class");
    // "A successful test" from the store: a pass this session, or one the server stored.
    const run = async (test: Answer, over: Partial<WizardInput> = {}) => {
      const w = createWizard(input(fakeFetch(LIST, test), over));
      const before = wizardTestSucceeded(w.get());
      await w.runTest("fr");
      return { before, after: wizardTestSucceeded(w.get()) };
    };
    assert.deepEqual(await run({ status: 200, body: { ok: true, ms: 420, mode: "lead", budgetMs: 4000, lastTestAt: AT } }), { before: false, after: true }, "a pass");
    assert.deepEqual(await run({ status: 200, body: { ok: false, reason: "timeout", mode: "lead", budgetMs: 4000, lastTestAt: AT } }), { before: false, after: false }, "a failure");
    assert.deepEqual(await run({ status: 403, body: { error: "write_off" } }), { before: false, after: false }, "a refusal");
    assert.deepEqual(
      await run({ status: 200, body: { ok: false, reason: "timeout", mode: "lead", budgetMs: 4000, lastTestAt: AT } }, { resume: { ...CONNECTOR, lastTestAt: AT, lastTestOk: true } }),
      { before: true, after: false },
      "a stored pass counts; a new failure (stored) takes it away",
    );
    const AW = read("components/vox/AgentWizard.tsx");
    assert.match(AW, /const lead = testStepVariants\(wizardTestSucceeded\(w\)\);/);
    assert.match(AW, /<Button variant=\{lead\.run\} size="sm" onClick=\{\(\) => void w\.runTest\(locale\)\}/, "« Tester » takes lead.run");
    assert.match(AW, /<Button variant=\{lead\.next\} onClick=\{\(\) => void w\.toNumber\(\)\}[^>]*data-next="test">/, "« Continuer vers le numéro » takes lead.next");
    assert.match(AW, /data-why>/, "the warning sentence stays");
    ok("C: before a successful test « Tester » primary / « Continuer » secondary, after one swapped; a pass = this session's ok or a stored pass; mutants caught");
  }

  // ── D. one wizard width on every step ────────────────────────────────────
  {
    /** Rules that make the wizard ROOT (the stepper's box) or the stepper narrower on some step: any max-width / width on a root selector other than the plain one. */
    const offenders = (src: string): string[] => {
      const out: string[] = [];
      const re = /([^{}]*\.vx-wizard[^{}]*)\{([^{}]*)\}/g;
      for (const m of src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(re)) {
        const sel = m[1].trim();
        const body = m[2];
        if (!/\b(max-)?width\s*:/.test(body)) continue;
        for (const one of sel.split(",").map((x) => x.trim())) {
          const root = /^\.vx-editor\.vx-wizard(?=$|[:[])/.test(one) && !/\s|>/.test(one.replace(/:has\([^)]*\)/g, "").replace(/:not\([^)]*\)/g, ""));
          if (root && one !== ".vx-editor.vx-wizard") out.push(`${one}: a step-dependent width on the wizard root`);
          if (/^(\.vx-wizard__steps|\.vx-wizard >? ?nav|\.vx-editor\.vx-wizard >? ?nav)$/.test(one)) out.push(`${one}: a width on the stepper`);
        }
      }
      return out;
    };
    assert.deepEqual(offenders(css), [], "no step-dependent width on the wizard root or the stepper");
    const full = ruleAt(css, "    .vx-editor.vx-wizard");
    assert.ok(full, "the full-width rule");
    assert.match(full.body, /max-width: none;/);
    assert.match(css.slice(css.lastIndexOf("@media", full.at), full.at), /^@media \(min-width: 56\.25rem\) \{\s*$/, "from 900 px: an existing breakpoint, no new one");
    // Step 2's content may stay narrower, UNDER the stepper (never the nav).
    assert.match(ruleAt(css, '.vx-editor.vx-wizard[data-step="test"] > :not(nav)')?.body ?? "", /max-width: 56rem;/);
    // Mutants: the old aside-only rule; a narrower step-2 root.
    assert.equal(offenders(`${css}\n@media (min-width: 56.25rem) { .vx-editor.vx-wizard:has(> .vx-wizard__split > .vx-wizard__aside) { max-width: none; } }`).length, 1, "the old :has rule is caught");
    assert.equal(offenders(`${css}\n.vx-editor.vx-wizard[data-step="test"] { max-width: 56rem; }`).length, 1, "a narrower step-2 root is caught");
    assert.equal(offenders(`${css}\n.vx-wizard__steps { max-width: 40rem; }`).length, 1, "a width on the stepper is caught");
    ok("D: the wizard root is full width on every step from 900 px (existing breakpoint), step 2's content capped under the stepper; three mutants caught");
  }

  // ── E. the cost line ─────────────────────────────────────────────────────
  {
    const NOW = new Date("2026-12-14T12:00:00Z");
    const FUTURE = new Date("2026-12-20T12:00:00Z");
    const PAST = new Date("2026-12-10T12:00:00Z");
    const acct = (over: Partial<NumberEntitlementAccount>): NumberEntitlementAccount => ({ subscriptionStatus: "trialing", role: "user", trialEndsAt: FUTURE, products: null, ...over });
    const CONNECT = { base: "connect", addons: [] };
    const RECEPTION = { base: "reception", addons: [] };
    const rows: [string, NumberEntitlementAccount, { lifetime: number; held: number }, NumberCostKind | null][] = [
      ["running trial, never bought", acct({}), { lifetime: 0, held: 0 }, "trial"],
      ["running trial, no end date", acct({ trialEndsAt: null }), { lifetime: 0, held: 0 }, "trial"],
      ["trial number already used", acct({}), { lifetime: 1, held: 1 }, null],
      ["trial past its end", acct({ trialEndsAt: PAST }), { lifetime: 0, held: 0 }, null],
      ["trial paused", acct({ subscriptionStatus: "trial_paused" }), { lifetime: 0, held: 0 }, null],
      ["active connect plan, room left", acct({ subscriptionStatus: "active", products: CONNECT }), { lifetime: 0, held: 0 }, "plan"],
      ["active connect plan, full", acct({ subscriptionStatus: "active", products: CONNECT }), { lifetime: 1, held: 1 }, null],
      ["active reception plan (no number entitlement)", acct({ subscriptionStatus: "active", products: RECEPTION }), { lifetime: 0, held: 0 }, null],
      ["canceled", acct({ subscriptionStatus: "canceled" }), { lifetime: 0, held: 0 }, null],
      ["admin (internal test, no statement)", acct({ role: "admin" }), { lifetime: 0, held: 0 }, null],
    ];
    const offenders = (kind: typeof numberCostKind): string[] =>
      rows.flatMap(([what, a, c, want]) => (kind(a, c, NOW) === want ? [] : [`${what}: ${kind(a, c, NOW)} ≠ ${want}`]));
    assert.deepEqual(offenders(numberCostKind), []);
    // A line only where the gate lets the claim buy (never beside a refused claim).
    for (const [what, a, c] of rows) if (numberCostKind(a, c, NOW) !== null) assert.equal(numberEntitlementRefusal(a, c, NOW), null, `${what}: a line only when entitled`);
    // Mutants: a trial line for every trialing account; a plan line for every active account.
    assert.ok(offenders((a) => (a.subscriptionStatus === "trialing" ? "trial" : null)).length >= 3, "a trial line ignoring the gate is caught");
    assert.ok(offenders((a, c, n) => (a.subscriptionStatus === "active" ? "plan" : numberCostKind(a, c, n))).length >= 2, "a plan line for any active account is caught");

    // The server's read: only with numbers open; fail-closed.
    let calls = 0;
    const deps = (k: () => Promise<unknown>) => ({ loadNumberCost: () => (calls++, k()) as Promise<NumberCostKind | null> });
    assert.equal(await wizardNumberCost("u-mock", false, deps(async () => "trial")), null, "numbers closed → no line");
    assert.equal(calls, 0, "numbers closed → not even read");
    assert.equal(await wizardNumberCost("u-mock", true, deps(async () => "trial")), "trial");
    assert.equal(await wizardNumberCost("u-mock", true, deps(async () => "plan")), "plan");
    assert.equal(await wizardNumberCost("u-mock", true, deps(async () => null)), null);
    assert.equal(await wizardNumberCost("u-mock", true, deps(async () => "free-mock")), null, "an unknown kind → no line");
    assert.equal(await wizardNumberCost("u-mock", true, deps(async () => Promise.reject(new Error("db down (mock)")))), null, "a read error → no line");
    assert.equal(await wizardNumberCost("u-mock", true, {}), null, "no loader → no line");

    // The words: one sentence per kind, no figure.
    const WANT: Record<VoxLocale, Record<NumberCostKind, string>> = {
      fr: { trial: "Inclus dans votre essai : rien n'est facturé.", plan: "Inclus dans votre offre." },
      en: { trial: "Included in your trial: nothing is charged.", plan: "Included in your plan." },
    } as Record<VoxLocale, Record<NumberCostKind, string>>;
    for (const l of VOX_LOCALES) {
      const cost = (W(l).number as unknown as { cost: Record<string, string> }).cost;
      assert.deepEqual(Object.keys(cost).sort(), [...NUMBER_COST_KINDS].sort(), `${l}: one sentence per kind, no other`);
      for (const k of NUMBER_COST_KINDS) {
        assert.equal(cost[k], WANT[l][k], `${l} ${k}`);
        assert.doesNotMatch(cost[k], /\d/, `${l} ${k}: no figure`);
      }
      // Drawn: ONE line under « Prendre ce numéro », only with the button.
      const card = (over: { canTake?: boolean; costLine?: string | null }) =>
        decode(wrap(l, h(NumberSummary, { title: "t", e164: NUM(3), canTake: over.canTake ?? true, taking: false, onTake: () => {}, takeLabel: W(l).number.take, costLine: over.costLine })));
      const html = card({ costLine: WANT[l].trial });
      assert.equal((html.match(/data-number-cost=/g) ?? []).length, 1, `${l}: one cost line`);
      assert.ok(html.indexOf("data-claim") < html.indexOf(`>${WANT[l].trial}</p>`), `${l}: under the take button`);
      assert.doesNotMatch(card({ costLine: null }), /data-number-cost/, `${l}: no kind → no line`);
      assert.doesNotMatch(card({ canTake: false, costLine: WANT[l].trial }), /data-number-cost/, `${l}: no take button → no line`);
    }
    const AW = read("components/vox/AgentWizard.tsx");
    assert.match(AW, /costLine=\{numberCost \? t\(`account\.wizard\.number\.cost\.\$\{numberCost\}`\) : null\}/, "the line's words from the server's kind");
    assert.match(read("app/vox-site/[locale]/compte/render.tsx"), /numberCost=\{w\.numberCost\}/, "the page passes the server's kind");
    // The kind is never decided on the client: no entitlement module in the client files.
    for (const f of ["components/vox/AgentWizard.tsx", "components/vox/NumberList.tsx"]) assert.doesNotMatch(read(f), /number-entitlement|lib\/connectors\/number-cost"/, `${f}: no server module`);
    ok("E: trial (running, never bought) / plan (active connect, room left) lines, none elsewhere (admin, used, full, inactive, reception); fail-closed read; one line under the button; mutants caught");
  }

  console.log(`vox-wizard-review: all assertions passed (${passed} groups)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
