// A refused account's wizard (VP 14/12): the refusal sentence ONCE per
// screen, and a plan limit in INK.
//   - steps 1 and 2: the sentence once, as the intro note above the stepper
//     (the early warning);
//   - step 3: the sentence once, INSIDE the step's card, « Voir votre offre »
//     right under it, no intro note;
//   - the claim line's look (ClaimNotice claimNoticeClass): a PLAN LIMIT
//     (claimSeesPlan: account_inactive, number_entitlement_*, trial_limit)
//     is ink (vx-editor__status--plan) whether it came up front or from a
//     claim-time 409; every other refusal keeps the error style.
// The REAL AgentWizard is drawn at each step through a fake of its React
// binding (lib/vox-wizard-step-harness.ts: the real store, no network).
// Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-wizard-blocked-ink.test.ts
import "./lib/site-render-harness";
import { setFakeWizardStep } from "./lib/vox-wizard-step-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AgentWizard } from "../../components/vox/AgentWizard";
import { claimNoticeClass } from "../../components/vox/ClaimNotice";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { CLAIM_SEE_PLAN } from "../../lib/connectors/client/claim-see-plan";
import type { ClaimRefusal } from "../../lib/connectors/client/wizard-requests";
import { NUMBER_GATE_REFUSALS, type NumberGateRefusal } from "../../lib/connectors/number-cost-kind";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const CONNECTOR = { id: "11111111-1111-4111-8111-111111111111", name: "agent-mock", mode: "lead" as const };
const claimSentence = (l: VoxLocale, r: string) => (voxMessages(l).Vox.account!.wizard.number.claim as Record<string, string>)[r];

type Step = "details" | "test" | "number";
/** The real wizard drawn at `step` for an account refused with `r` (step 1: a new agent; steps 2 and 3: a resumed one). */
function draw(l: VoxLocale, step: Step, r: NumberGateRefusal | null): string {
  setFakeWizardStep(step === "test" ? "test" : null);
  const html = renderToStaticMarkup(
    h(
      AppRouterContext.Provider,
      { value: ROUTER },
      h(
        VoxIntlProvider,
        { locale: l, messages: voxMessages(l) },
        h(ToastProvider, null, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: step === "details" ? null : CONNECTOR, supportEmail: null, supportUrl: null, voiceChoice: null, numberRefusal: r })),
      ),
    ),
  );
  setFakeWizardStep(null);
  return decode(html);
}

const count = (html: string, s: string) => html.split(`>${s}<`).length - 1;

/** The once-per-screen rule's offenders for one drawn step. */
function offenders(html: string, step: Step, said: string): string[] {
  const out: string[] = [];
  const drawnStep = /data-step="([a-z]+)"/.exec(html)?.[1];
  if (drawnStep !== step) out.push(`drew step ${drawnStep}, not ${step}`);
  const n = count(html, said);
  if (n !== 1) out.push(`the sentence ${n} times, not once`);
  if (step === "number") {
    const card = html.indexOf('data-wizard-split="number"');
    const at = html.indexOf(`>${said}<`);
    if (html.includes("data-number-refusal-intro")) out.push("the intro note on step 3");
    if (!(card > 0 && at > card)) out.push("the sentence not inside step 3's card");
    const plan = html.indexOf("data-see-plan");
    if (!(plan > at && html.slice(at, plan).split("<p").length - 1 === 1)) out.push("« Voir votre offre » not right under the sentence");
    const line = /<p class="([^"]*)" role="status" data-claim-error="[a-z_]+">/.exec(html)?.[1] ?? "";
    if (!/\bvx-editor__status--plan\b/.test(line) || /--error\b/.test(line)) out.push(`the claim line's class « ${line} » is not ink`);
  } else {
    if (!html.includes(`data-number-refusal-intro=`)) out.push("no intro note on steps 1 / 2");
    if (html.indexOf("data-number-refusal-intro") > html.indexOf("vx-wizard__steps")) out.push("the intro note after the stepper");
  }
  return out;
}

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

// ── once per screen, per step ─────────────────────────────────────────────
for (const l of VOX_LOCALES)
  for (const r of NUMBER_GATE_REFUSALS) {
    const said = claimSentence(l, r);
    assert.ok(said, `${l} ${r}: an existing claim sentence`);
    for (const step of ["details", "test", "number"] as const) {
      const html = draw(l, step, r);
      assert.deepEqual(offenders(html, step, said), [], `${l} ${r} step ${step}`);
    }
    // Mutant: the intro note left on step 3 (planted before the stepper) → the sentence twice → RED.
    const step3 = draw(l, "number", r);
    const planted = step3.replace("<nav", `<p class="vx-note vx-account__readonly" data-number-refusal-intro="${r}">${said}</p><nav`);
    const caught = offenders(planted, "number", said);
    assert.ok(caught.some((x) => x.includes("2 times")) && caught.includes("the intro note on step 3"), `${l} ${r}: the intro note on step 3 is caught (${caught.join(" | ")})`);
    // Mutant: the error class on a plan limit → RED.
    const red = step3.replace("vx-editor__status vx-editor__status--plan", "vx-editor__status vx-editor__status--error");
    assert.ok(offenders(red, "number", said).some((x) => x.includes("is not ink")), `${l} ${r}: the error class on a plan limit is caught`);
    // Presence: an entitled account says no refusal sentence on any step.
    for (const step of ["details", "test", "number"] as const) assert.equal(count(draw(l, step, null), said), 0, `${l} ${r} entitled, step ${step}: no refusal sentence`);
  }
ok("once per screen: steps 1 and 2 → the intro note (above the stepper), step 3 → inside the card with « Voir votre offre » right under it, no intro (fr + en × every gate refusal); mutants caught");

// ── the claim line's look: plan limit = ink, wherever it came from ────────
{
  const ERRORS: ClaimRefusal[] = ["purchase_failed", "number_taken", "network", "generic", "claim_in_progress", "daily_purchase_cap", "offer_stale"];
  for (const r of CLAIM_SEE_PLAN) assert.equal(claimNoticeClass(r), "vx-editor__status vx-editor__status--plan", `${r}: a plan limit, ink (up front or at claim time)`);
  for (const r of NUMBER_GATE_REFUSALS) assert.ok((CLAIM_SEE_PLAN as readonly string[]).includes(r), `${r}: every up-front refusal is a plan limit`);
  for (const r of ERRORS) assert.equal(claimNoticeClass(r), "vx-editor__status vx-editor__status--error", `${r}: an error keeps the error style`);
  assert.equal(claimNoticeClass(null), "vx-editor__status");
  // The ink rule is the ink token, never the error token.
  const at = css.indexOf("  .vx-editor__status--plan {");
  assert.ok(at >= 0, "the plan rule");
  const body = css.slice(at, css.indexOf("}", at));
  assert.match(body, /color: var\(--vx-on-surface\);/, "ink");
  assert.doesNotMatch(body, /danger|error/, "never the error token");
  ok("claim line: a plan limit (account_inactive, number_entitlement_*, trial_limit) → ink, wherever it came from; errors (purchase_failed, number_taken, …) keep the error style; the rule is --vx-on-surface");
}

console.log(`vox-wizard-blocked-ink: all assertions passed (${passed} groups)`);
