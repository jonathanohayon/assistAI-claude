// The free trial includes 2 agents (Jonathan 16/12; was 1), ONE number and
// shared minutes (both unchanged):
//   1. the limit: DEFAULT_CONNECTOR_LIMITS.trial = 2, read through the same
//      maxConnectors / canAddConnector the create route applies; a trial's
//      3rd create → trial_limit;
//   2. the create's trial_limit sentence names the LIMIT (the REAL
//      AgentWizard drawn with the create's 409 and the page's agentMax): 2 →
//      « …ses 2 agents… » / « …its 2 agents… »; a mutant limit of 1 → not it;
//   3. the NUMBER for the 2nd agent: a trial with 2 agents whose 1st holds
//      the number. The claim's slot check (the OTHER live connectors = 1)
//      passes under the new limit, so the refusal is the number entitlement:
//      number_entitlement_trial_used, worded exactly « Votre essai inclut un
//      seul numéro. » / « Your trial includes one number only. », both up
//      front (numberStanding → the wizard's step 3) and at claim time (the
//      409 → claimRefusal → ClaimNotice). Under the OLD limit (1) the same
//      account was refused trial_limit instead (another sentence): the
//      mutant is caught. The same path through the real route + DB is
//      scripts/tests/number-entitlement-db.test.ts section 16.
// Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-trial-two-agents.test.ts
import "./lib/site-render-harness";
import { setFakeWizardProblem, setFakeWizardStep } from "./lib/vox-wizard-step-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AgentWizard } from "../../components/vox/AgentWizard";
import { ClaimNotice } from "../../components/vox/ClaimNotice";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { CLAIM_BLOCKING, claimRefusal } from "../../lib/connectors/client/wizard-requests";
import { canAddConnector, connectorsInTrial, maxConnectors } from "../../lib/connectors/entitlement";
import { DEFAULT_CONNECTOR_LIMITS, defaultConnectorLimits } from "../../lib/connectors/limits";
import { numberStanding } from "../../lib/connectors/number-cost";
import { numberEntitlementRefusal } from "../../lib/connectors/number-entitlement";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const wrap = (l: VoxLocale, node: ReactNode) =>
  decode(renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null, node)))));

const ON = { PRODUCT_ORDERS: "on" };
const OFF = {};
const NOW = new Date("2026-12-16T10:00:00.000Z");
// A running vox trial (mock): trialing, ends in 5 days, not an admin.
const TRIAL = { subscriptionStatus: "trialing", role: "user", site: "vox", trialEndsAt: new Date("2026-12-21T10:00:00.000Z"), products: null };

// ── 1. The limit ─────────────────────────────────────────────────────────
{
  assert.equal(DEFAULT_CONNECTOR_LIMITS.trial, 2, "the trial includes 2 agents");
  assert.equal(DEFAULT_CONNECTOR_LIMITS.paid, 5, "paid unchanged");
  const L = defaultConnectorLimits();
  assert.equal(maxConnectors(TRIAL, L), 2);
  for (const env of [ON, OFF]) {
    assert.deepEqual(canAddConnector(TRIAL, 1, L, env), { ok: true }, "a trial with 1 agent creates its 2nd");
    assert.deepEqual(canAddConnector(TRIAL, 2, L, env), { ok: false, reason: "trial_limit" }, "a trial with 2 agents: the 3rd → trial_limit");
  }
  console.log("ok: the trial limit is 2 (the 2nd agent created, the 3rd → trial_limit)");
}

// ── 2. The create's trial_limit sentence names the limit ──────────────────
{
  const SENT = {
    fr: { two: "Votre essai compte déjà ses 2 agents. L'ajout d'agents fait partie de l'offre.", one: "Votre essai compte déjà son agent. L'ajout d'agents fait partie de l'offre." },
    en: { two: "Your trial already has its 2 agents. Adding agents is part of the plan.", one: "Your trial already has its agent. Adding agents is part of the plan." },
  } as const;
  const drawRefused = (l: VoxLocale, agentMax: number) => {
    setFakeWizardProblem({ field: "form", reason: "trial_limit" });
    try {
      return wrap(l, h(AgentWizard, { locale: l, numbersOpen: true, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, agentMax }));
    } finally {
      setFakeWizardProblem(null);
    }
  };
  for (const l of VOX_LOCALES) {
    const html = drawRefused(l, maxConnectors(TRIAL, defaultConnectorLimits()));
    assert.ok(html.includes('data-problem="form.trial_limit"'), `${l}: the create's 409 trial_limit is drawn`);
    assert.ok(html.includes(`>${SENT[l].two}<`), `${l}: a trial's 3rd agent → the refusal names 2`);
    assert.ok(html.includes("data-see-plan"), `${l}: the offer is the way on`);
    // Mutant: the old limit (1) → the singular sentence, never « 2 agents ».
    const old = drawRefused(l, 1);
    assert.ok(old.includes(`>${SENT[l].one}<`) && !old.includes(SENT[l].two), `${l}: mutant (limit 1) caught`);
  }
  console.log("ok: the create's trial_limit sentence names the limit (2 → « ses 2 agents » / « its 2 agents »; mutant 1 caught)");
}

// ── 3. The 2nd agent's number: the trial's ONE number is used ─────────────
{
  const EXACT = { fr: "Votre essai inclut un seul numéro.", en: "Your trial includes one number only." } as const;
  // The account: 2 live agents, the 1st holds the trial's number (one claim that reached a purchase, held).
  const counts = { lifetime: 1, held: 1 };
  // The claim for the 2nd agent, in claimNumber's order (lib/connectors/numbers.ts):
  // slots = the OTHER live connectors (2 − 1) + unattached claims (0).
  const others = 2 - 1 + 0;
  const slots = canAddConnector(TRIAL, others, defaultConnectorLimits());
  assert.deepEqual(slots, { ok: true }, "the slot check passes for the 2nd agent under the trial limit 2");
  assert.equal(connectorsInTrial(TRIAL), true, "a trial: no extra_number_unavailable step");
  const code = numberEntitlementRefusal(TRIAL, counts, NOW);
  assert.equal(code, "number_entitlement_trial_used", "the number entitlement refuses: the trial's one number is used");
  // Mutant: the OLD limit (1) refused the same claim earlier, with trial_limit (another sentence).
  assert.deepEqual(canAddConnector(TRIAL, others, { trial: 1, paid: 5 }), { ok: false, reason: "trial_limit" }, "mutant (limit 1): trial_limit, not the number sentence");
  // Up front (the wizard's step 3 at page load): the same refusal, no cost line.
  assert.deepEqual(numberStanding(TRIAL, counts, NOW), { cost: null, refusal: "number_entitlement_trial_used" });
  // At claim time: the 409 body → its kind, blocking.
  const kind = claimRefusal(409, { error: code });
  assert.equal(kind, "number_entitlement_trial_used");
  assert.ok(CLAIM_BLOCKING.includes(kind), "no claim button after it");
  for (const l of VOX_LOCALES) {
    assert.equal((voxMessages(l).Vox.account!.wizard.number.claim as Record<string, string>)[kind], EXACT[l], `${l}: the existing sentence, unchanged`);
    const notice = wrap(l, h(ClaimNotice, { locale: l, claiming: false, claimError: kind, supportEmail: null, supportUrl: null }));
    assert.ok(notice.includes(`data-claim-error="number_entitlement_trial_used">${EXACT[l]}</p>`), `${l}: the claim's 409 → exactly « ${EXACT[l]} »`);
    // The wizard resumed at step 3 for the 2nd agent, refused up front.
    setFakeWizardStep(null);
    const step3 = wrap(
      l,
      h(AgentWizard, {
        locale: l,
        numbersOpen: true,
        allowedPorts: ALLOWED_PORTS,
        resume: { id: "22222222-2222-4222-8222-222222222222", name: "agent-two-mock", mode: "lead" },
        supportEmail: null,
        supportUrl: null,
        voiceChoice: null,
        numberRefusal: numberStanding(TRIAL, counts, NOW).refusal,
        agentMax: 2,
      }),
    );
    assert.ok(step3.includes('data-step="number"'), `${l}: the 2nd agent's wizard at step 3`);
    assert.ok(step3.includes(`>${EXACT[l]}<`), `${l}: step 3 says « ${EXACT[l]} » (never a generic error)`);
    assert.ok(!step3.includes(`>${(voxMessages(l).Vox.account!.wizard.number.claim as Record<string, string>).generic}<`), `${l}: no generic error`);
  }
  console.log("ok: the 2nd agent's number → exactly « Votre essai inclut un seul numéro. » / « Your trial includes one number only. » (up front and at claim time; mutant limit 1 caught)");
}

console.log("vox-trial-two-agents: all passed");
