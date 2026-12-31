// V6: the server side of the add-agent wizard. SERVER ONLY.
//
// What the wizard page may do, decided HERE from the switches and the
// account's page; the client gets the outcome as a kind and booleans only:
//   read_only = CONNECTORS_WRITE (and CLIENT_AGENT) closed for this session
//               (V5's voxAccess): V5's read-only line + back, zero controls;
//   cant_add  = the server refuses one more agent (canAdd: trial_limit /
//               max_reached / orders_closed): V5's line for that reason +
//               back, zero controls. The wizard never reaches a state that
//               needs a payment;
//   wizard    = the three steps; `numbersOpen` = CONNECTOR_NUMBERS gives this
//               session a provider (lib/connectors/numbers-switch.ts: dry /
//               on, admin for an admin): closed → step 3 says numbers open
//               soon, no claim;
//   resume    = ?agent=<id>, an agent of this account left before its
//               number: the wizard straight at step 3 for that agent (it
//               already counts toward the limit, so canAdd is not asked).
//               An id that is not one of the account's agents → 404; an
//               agent that already has its number → its settings page.
//   numberCost = VP 14/12: the cost line under « Prendre ce numéro », the
//               account's real state (lib/connectors/number-cost.ts), read
//               only when numbers are open; a read error → null (no line).
//   numberRefusal = the claim gate's refusal from the same facts: step 3
//               starts blocked with that refusal's sentence, no proposal
//               (a courtesy: the claim's 409 stays the authority; a read
//               error → null, the claim still refuses).
// The allowed ports are read from lib/net/safe-url.ts (server-only) and
// handed over, so the client's check never retypes them.
import { notFound, redirect } from "next/navigation";

import type { VoxAddView, VoxAgentsView } from "@/components/vox/agents";
import type { VoxLocale } from "@/components/vox/locales";
import { countryRows, type CountryRows } from "@/components/vox/country-search";
import { voxAgentHref, voxResumeHref } from "@/components/vox/routes";
import { voxVoiceChoiceView, type VoxVoiceChoice } from "@/components/vox/voices";
import { NUMBER_COST_KINDS, NUMBER_GATE_REFUSALS, type NumberStanding } from "@/lib/connectors/number-cost-kind";
import { COUNTRY_E164_PREFIX, connectorNumbersOpen } from "@/lib/connectors/numbers-switch";
import { WIZARD_COUNTRY } from "@/lib/connectors/client/wizard-requests";
import type { WizardResume } from "@/lib/connectors/client/wizard-store";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";
import type { TrialDeferred } from "@/lib/trial-history";

import { loadVoxAccount, type VoxAccountDeps } from "./account-source";

export type VoxWizardView =
  | { kind: "read_only" }
  | {
      kind: "cant_add";
      add: Exclude<VoxAddView, { kind: "add" }>;
      /** The way back to the account's existing agent: its page, or the wizard's resume link when it has no number yet; null = none. */
      existingHref: string | null;
      /** VP 05/12: the trial is over (VoxAccountData.trialPaused): the add line says adding is part of the plan. */
      paused: boolean;
    }
  | {
      kind: "wizard";
      numbersOpen: boolean;
      allowedPorts: number[];
      resume: WizardResume | null;
      /** A new agent asked for while one was left before its number: step 1 offers to go on with that one. null = none. */
      unfinished: { id: string; name: string } | null;
      /** The server's voiceChoice (#483), projected: the account's, or the resumed agent's own. null = no picker. */
      voiceChoice: VoxVoiceChoice | null;
      /** The cost line's kind (VP 14/12); null = no line. */
      numberCost: NumberStanding["cost"];
      /** The claim gate's refusal at page load (VP 14/12); null = not refused (or unknown). */
      numberRefusal: NumberStanding["refusal"];
      /** The country field's rows, named here; null = numbers closed, no field. */
      numberCountries: CountryRows | null;
      /** The agents this account may have (page.limits.max, the limits in force): the create's trial_limit sentence names it. */
      agentMax: number;
    };

/**
 * The account's existing agent (at the trial limit, its first one): the
 * wizard's resume link when it was left before its number ("Reprendre"),
 * else its settings page. The trial's one number used: always its page, the
 * number step could only refuse. No agent → null.
 */
export function existingAgentHref(view: VoxAgentsView, locale: VoxLocale, numberUsed = false): string | null {
  const a = view.agents.find((x) => !x.derived) ?? view.agents[0];
  if (!a) return null;
  return a.resume && !numberUsed ? voxResumeHref(locale, a.id) : voxAgentHref(locale, a.id);
}

/** The newest agent left before its number and switched on (the list is oldest first); null = none, or writes are closed. */
export function unfinishedAgent(view: VoxAgentsView): { id: string; name: string } | null {
  const a = view.agents.filter((x) => !x.derived && x.resume && x.enabled).at(-1);
  return a ? { id: a.id, name: a.name } : null;
}

/** Pure: the wizard's view from the account's view, the switches and the session's role. */
export function voxWizardView(
  view: VoxAgentsView,
  env: Record<string, string | undefined>,
  isAdmin: boolean,
  resumeId: string | null,
  locale: VoxLocale,
  paused = false,
): VoxWizardView {
  if (view.readOnly) return { kind: "read_only" };
  let resume: WizardResume | null = null;
  if (resumeId !== null) {
    const a = view.agents.find((x) => x.id === resumeId && !x.derived);
    if (!a) notFound();
    if (!a.resume) redirect(voxAgentHref(locale, a.id));
    // F1: the stored last test travels with it (the stepper reads it, never navigation).
    resume = { id: a.id, name: a.name, mode: a.mode, lastTestAt: a.lastTestAt, lastTestOk: a.lastTestOk, ...(a.enabled ? {} : { enabled: false as const }) };
  } else if (view.add.kind !== "add") {
    return { kind: "cant_add", add: view.add, existingHref: existingAgentHref(view, locale), paused };
  }
  return {
    kind: "wizard",
    numbersOpen: connectorNumbersOpen(isAdmin, env),
    allowedPorts: [...ALLOWED_PORTS],
    resume,
    unfinished: resume ? null : unfinishedAgent(view),
    voiceChoice: null,
    numberCost: null,
    numberRefusal: null,
    numberCountries: null,
    agentMax: view.max,
  };
}

/** The wizard's view and the account's trialReused (#562, loadVoxAccount's one read; read `=== true`) and trialDeferred (VP 17/12; { cause } | null). */
export type VoxWizardPage = VoxWizardView & { /** The account the page is rendered for. */ userId: string; trialReused: boolean; trialDeferred: TrialDeferred; /** The account's calls, so its microphone tests, are not refused. */ callsServed: boolean };

export async function loadVoxWizard(locale: VoxLocale, deps: VoxAccountDeps, resumeId: string | null): Promise<VoxWizardPage> {
  const { view, userId, trialPaused, callsPaused, trialReused, trialDeferred } = await loadVoxAccount(locale, deps);
  const w = voxWizardView(view, deps.env, await deps.isAdmin(), resumeId, locale, trialPaused);
  const callsServed = !trialPaused && !callsPaused;
  if (w.kind === "cant_add" && w.add.kind === "trial" && w.existingHref) {
    const { refusal } = await wizardNumberStanding(userId, connectorNumbersOpen(await deps.isAdmin(), deps.env), deps);
    if (refusal === "number_entitlement_trial_used") return { ...w, existingHref: existingAgentHref(view, locale, true), userId, trialReused, trialDeferred, callsServed };
  }
  if (w.kind !== "wizard") return { ...w, userId, trialReused, trialDeferred, callsServed };
  // The voice choice is read on the server (the same reader as GET
  // …/connectors/voice-choice, or the resumed agent's own as GET [id]).
  const [choice, detail, standing, numberCountries] = await Promise.all([
    deps.loadVoiceChoice ? deps.loadVoiceChoice(userId, w.resume?.id ?? null) : null,
    // B7: a resumed agent's saved address, shown in its field.
    w.resume && deps.loadDetail ? deps.loadDetail(userId, w.resume.id) : null,
    wizardNumberStanding(userId, w.numbersOpen, deps),
    wizardNumberCountries(userId, w.numbersOpen, locale, deps),
  ]);
  const resume = w.resume && detail?.url ? { ...w.resume, url: detail.url } : w.resume;
  // Offered only when going on leads to a number: numbers open, and the claim gate not refusing this account.
  const unfinished = w.numbersOpen && !standing.refusal && callsServed ? w.unfinished : null;
  return { ...w, userId, resume, unfinished, voiceChoice: voxVoiceChoiceView(choice), trialReused, numberCost: standing.cost, numberRefusal: standing.refusal, numberCountries, trialDeferred, callsServed };
}

/** The country field's rows, only when numbers are open. Not read, or none to choose → the launch country alone, no error. */
export async function wizardNumberCountries(userId: string, numbersOpen: boolean, locale: VoxLocale, deps: Pick<VoxAccountDeps, "loadNumberCountries">): Promise<CountryRows | null> {
  if (!numbersOpen) return null;
  const alone = () => countryRows({ countries: [{ code: WIZARD_COUNTRY, dialCode: COUNTRY_E164_PREFIX[WIZARD_COUNTRY].slice(1), available: true }], defaultCountry: WIZARD_COUNTRY }, locale);
  if (!deps.loadNumberCountries) return alone();
  try {
    return countryRows(await deps.loadNumberCountries(userId), locale) ?? alone();
  } catch {
    return alone();
  }
}

const NO_STANDING: NumberStanding = { cost: null, refusal: null };

/**
 * The cost line's kind and the gate's refusal, only when numbers are open.
 * No loader, a rejection or an unknown value → neither (no line, no up-front
 * block: the claim's 409 still refuses). Never both: a refusal drops the line.
 */
export async function wizardNumberStanding(userId: string, numbersOpen: boolean, deps: Pick<VoxAccountDeps, "loadNumberStanding">): Promise<NumberStanding> {
  if (!numbersOpen || !deps.loadNumberStanding) return NO_STANDING;
  try {
    const s = await deps.loadNumberStanding(userId);
    const refusal = NUMBER_GATE_REFUSALS.find((x) => x === s?.refusal) ?? null;
    const cost = refusal ? null : (NUMBER_COST_KINDS.find((x) => x === s?.cost) ?? null);
    return { cost, refusal };
  } catch {
    return NO_STANDING;
  }
}
