// The admin's NUMBER STANDING block (/admin/users/[userId]/agent), PURE: why
// an account can or cannot take a phone number, from the facts the claim gate
// itself reads (lib/connectors/number-cost.ts loadAdminNumberStanding). Never
// a second copy of the rule:
//   - the verdict is the gate's own numberStanding (computed in the loader);
//   - the fresh-trial button follows the route's own acceptance rule
//     (lib/trial-override-rule.ts freshTrialSite);
//   - the tenant's sentence is a KEY under Vox.account.wizard.number (the
//     wizard's own key, resolved from messages/vox/fr.json by the block).
import type { NumberStandingFacts } from "@/lib/connectors/number-cost";
import type { NumberCostKind, NumberGateRefusal } from "@/lib/connectors/number-cost-kind";
import { freshTrialSite } from "@/lib/trial-override-rule";

import { adminInstant } from "./fresh-trial-copy";

export type NumberStandingVerdict =
  /** An admin-role account: the claim never checks it (the internal purchase test). */
  | { kind: "skipped" }
  /** The gate lets the claim buy; cost = the wizard's cost line (null = none). */
  | { kind: "entitled"; cost: NumberCostKind | null }
  /** The gate refuses: the claim's 409 code. */
  | { kind: "refused"; code: NumberGateRefusal };

export type NumberStandingLine = { label: string; value: string };

export type NumberStandingView = {
  lines: NumberStandingLine[];
  verdict: NumberStandingVerdict;
  /** What the verdict means, for the admin (French, like the rest of the admin). */
  verdictText: string;
  /** The key, under Vox.account.wizard.number, of the sentence the tenant sees; null = none. */
  tenantKey: string | null;
  /** The fresh-trial button: only where POST …/fresh-trial would accept. */
  freshTrial: boolean;
  /**
   * VP 17/12: « essai différé »: the trial history could not be asked at
   * verification, the trial never started; the fresh-trial button starts it.
   * { cause } | null. Data only (the block's rendering is the FE's).
   */
  trialDeferred: { cause: "key_missing" | "lookup_failed" } | null;
};

const REFUSAL_TEXT: Readonly<Record<NumberGateRefusal, string>> = {
  account_inactive: "Refusé : le compte n'est pas actif (essai terminé ou en pause, ou abonnement arrêté).",
  number_entitlement_trial_used: "Refusé : l'essai a déjà servi son numéro.",
  number_entitlement_plan_full: "Refusé : l'offre a déjà son numéro inclus.",
  number_entitlement_none: "Refusé : l'offre du compte n'inclut pas de numéro.",
};

const COST_TEXT: Readonly<Record<NumberCostKind, string>> = {
  trial: "Autorisé : le numéro est inclus dans l'essai.",
  plan: "Autorisé : le numéro est inclus dans l'offre.",
};

export function numberStandingView(f: NumberStandingFacts): NumberStandingView {
  const lines: NumberStandingLine[] = [
    { label: "Rôle", value: f.role ?? "—" },
    { label: "Statut", value: f.subscriptionStatus },
    { label: "Fin d'essai", value: adminInstant(f.trialEndsAt) },
    { label: "Essai relancé par un admin", value: f.trialRestartedAt ? adminInstant(f.trialRestartedAt) : "jamais" },
    {
      label: f.trialRestartedAt ? "Numéros pris depuis la relance" : "Numéros pris (depuis toujours)",
      value: String(f.counts.lifetime),
    },
    { label: "Numéros détenus", value: String(f.counts.held) },
  ];
  const freshTrial = freshTrialSite(f) !== null;
  const trialDeferred = f.trialDeferred ?? null;
  if (f.role === "admin") {
    return {
      lines,
      verdict: { kind: "skipped" },
      verdictText: "Compte admin : la vérification des numéros ne s'applique pas (achat test interne).",
      tenantKey: null,
      freshTrial,
      trialDeferred,
    };
  }
  const { refusal, cost } = f.standing;
  if (refusal) {
    return { lines, verdict: { kind: "refused", code: refusal }, verdictText: REFUSAL_TEXT[refusal], tenantKey: `claim.${refusal}`, freshTrial, trialDeferred };
  }
  return {
    lines,
    verdict: { kind: "entitled", cost },
    verdictText: cost ? COST_TEXT[cost] : "Autorisé.",
    tenantKey: cost ? `cost.${cost}` : null,
    freshTrial,
    trialDeferred,
  };
}
