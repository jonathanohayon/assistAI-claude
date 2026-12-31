"use client";

// V6: the add-agent wizard (C3 §2's steps, C2 .panel structure). The state,
// rules and requests are the headless store's
// (lib/connectors/client/wizard-store.ts); this file only draws them. It is
// only rendered when the server opened writes for this session and the
// account may add an agent (or resumes one left before its number): the
// read-only and can't-add pages carry no control at all (../render).
//   1 Votre agent: name, https address (the server's ports, handed
//     over), Tamara's role, the agent's voice ("Voix N", never a supplier
//     name; the engine stays the account's). Continuer creates the agent
//     WITHOUT a number and shows its secret ONCE (SecretField "revealed").
//   2 Testez: the result in words; a pass says this try's time (V10, built
//     client-side from the route's ms, never in the server HTML); a mode
//     saved after a test says "run it again". Continuing without a pass
//     shows why it matters. VP 14/12: before a successful test « Tester » is
//     the primary button and « Continuer vers le numéro » the secondary;
//     after one (wizardTestSucceeded) they swap.
//   3 Son numéro: the numbers the API offers (up to five, the kit's choice
//     rows: NumberList), « Voir d'autres numéros », a summary card with the
//     picked one and "Prendre ce numéro" (the store's one idempotency key per
//     attempt, the proposal's offer token sent untouched) with ONE cost line
//     from the account's real state (numberCost, chosen on the server), then the number
//     big in mono and "Appelez-le" (tel:). Numbers closed → one neutral line.
//   Step 1's form sits beside two code blocks (what Tamara sends, what the
//   agent answers) when the line is wide enough; every panel is the kit card
//   (.vx-panel).
// Every refusal is one sentence from the copy, by kind: never a raw code.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { createSeesPlan } from "@/lib/connectors/client/claim-see-plan";
import { DEFAULT_CONNECTOR_LIMITS } from "@/lib/connectors/limits";
import { useWizard } from "@/lib/connectors/client/use-wizard";
import { wizardUnsaved } from "@/lib/connectors/client/wizard-store";
import { WIZARD_STEPS, wizardTestDone, wizardTestSucceeded, type DetailsProblem, type WizardDraft, type WizardResume, type WizardStep } from "@/lib/connectors/client/wizard-store";
import { CONTAINS_MAX, CONTAINS_MIN } from "@/lib/connectors/number-contains";
import type { NumberCostKind, NumberGateRefusal } from "@/lib/connectors/number-cost-kind";
import type { ConnectorMode } from "@/lib/connectors/types";
import { CONNECTOR_NAME_MAX } from "@/lib/connectors/validate";
import { formatPhone } from "@/lib/format-phone";

import { Button, TextLink } from "./Button";
import { ClaimNotice } from "./ClaimNotice";
import { CodeBlock } from "./CodeBlock";
import { DrawnCheck } from "./DrawnCheck";
import { InfoTip, type VoxAgentTips } from "./InfoTip";
import { Input, Select } from "./Field";
import type { VoxLocale } from "./locales";
import { dropsLeadingZero } from "@/lib/connectors/leading-zero";

import type { CountryRows } from "./country-search";
import { CountryPicker } from "./CountryPicker";
import { NumberCopy } from "./NumberCopy";
import { AgentChoice, initialAgentChoice, type AgentChoiceValue } from "./AgentChoice";
import { SAMPLE_AGENT_URL } from "./sample-agent";
import { NumberList, NumberSummary, numberListLook } from "./NumberList";
import { Card, LabelTip, Panel, PanelRow } from "./Panel";
import { useVoxRailRefresh } from "./rail-refresh";
import { voxAgentHref, voxLiveTestHref, voxHref, voxResumeHref } from "./routes";
import { SecretField } from "./SecretField";
import { agentItselfFailed, testStateMessage } from "./test-result";
import { AddressHelp } from "./AddressHelp";
import { TestExchange } from "./TestExchange";
import { SignInAgain } from "./SignInAgain";
import { useToast } from "./Toast";
import { VoicePicker } from "./VoicePicker";
import { voxPickableVoices, type VoxVoiceChoice } from "./voices";
import { useLeaveWarning } from "./leave-warning";
import { forgetUnsaved, keepUnsaved, SETUP_UNSAVED, unsavedFor } from "./unsaved-memory";
import { UnsavedKept } from "./UnsavedKept";
import { LeaveGuard } from "./LeaveGuard";

export type AgentWizardProps = {
  locale: VoxLocale;
  /** CONNECTOR_NUMBERS gives this session a provider (the server's word). */
  numbersOpen: boolean;
  /** lib/net/safe-url.ts ALLOWED_PORTS (read on the server). */
  allowedPorts: readonly number[];
  /** An agent left before its number: straight to step 3. */
  resume: WizardResume | null;
  /** An agent already created and left before its number (wizard-source.ts unfinishedAgent): step 1 offers to go on with it. null / absent = none. */
  unfinished?: { id: string; name: string } | null;
  /** The vox support e-mail link (components/vox/support.ts), null while no address is set: no link. */
  /** The vox support address (VOX_SUPPORT_EMAIL, read by the server page: lib/vox-support-email.ts); null = none yet. */
  supportEmail: string | null;
  /** The support WhatsApp link (built by the server page: lib/support-contact.ts); null = none. */
  supportUrl: string | null;
  /** The server's voiceChoice (the account's, or the resumed agent's own); null = no picker. */
  voiceChoice: VoxVoiceChoice | null;
  /** M3: the server switch VOX_ENGINE_CHOICE (voxEngineChoiceEnabled, read by the page): the engine is chosen per agent. */
  engineChoice?: boolean;
  /** The « i » notes (address, role, secret), built on the server from the contract facts (compte/agent-tips.ts); absent = none. */
  tips?: VoxAgentTips;
  /**
   * The question « Quel agent Tamara doit-elle interroger ? » (AgentChoice;
   * VOX_SAMPLE_AGENT_LIVE, read by the page): the demo agent, chosen in
   * advance for a new agent, or the customer's own address.
   * false / absent = no question, the address field alone.
   */
  sampleAgent?: boolean;
  /** Step 1's code blocks beside the form (what Tamara sends, what the agent answers), built on the server from the contract facts (compte/agent-tips.ts voxWizardContract); absent = the form alone. */
  contract?: VoxWizardContract;
  /**
   * The cost line under « Prendre ce numéro » (VP 14/12), the account's real
   * state read on the server (lib/connectors/number-cost.ts numberCostKind):
   * "trial" / "plan"; null / absent = no line (unclear, or the claim would be refused).
   */
  numberCost?: NumberCostKind | null;
  /**
   * VP 14/12: the claim gate's refusal, decided on the server at page load
   * (wizard-source.ts numberRefusal). Set → step 3 starts BLOCKED with that
   * refusal's claim sentence (no proposal, no list, no « Prendre ce
   * numéro »), and the same sentence is said above the stepper. A courtesy:
   * the claim's 409 stays the authority. null / absent = not known refused.
   */
  numberRefusal?: NumberGateRefusal | null;
  /**
   * The countries a number can be chosen in, named by the server
   * (country-search.ts countryRows). null / absent = numbers are closed: no field.
   */
  numberCountries?: CountryRows | null;
  /**
   * The agents this account may have (the server's page.limits.max, read
   * from the connector limits in force): the create's trial_limit sentence
   * names it. Absent = the default trial limit (trial_limit only happens in
   * a trial).
   */
  agentMax?: number;
  /**
   * The live test card's title (./test-card-title.ts), when this account can run a test now: step 3 then says the agent
   * can be tried at the microphone before a number is taken. null / absent = no such line.
   */
  micFirst?: boolean;
  /** The account this page was rendered for (lib/connectors/expected-account.ts): its writes are refused under another one. */
  accountId?: string | null;
};

/** The step-2 buttons' variants: « Tester » leads until a successful test, then « Continuer vers le numéro » does (VP 14/12). */
export function testStepVariants(succeeded: boolean): { run: "primary" | "secondary"; next: "primary" | "secondary" } {
  return succeeded ? { run: "secondary", next: "primary" } : { run: "primary", next: "secondary" };
}

/** One contract code block: its title and its code sample (finished strings: no figure is typed in the copy). */
export type VoxWizardContractCard = { title: string; code: string };
export type VoxWizardContract = { sends: VoxWizardContractCard; replies: VoxWizardContractCard };

/** What is kept of step 1 while the visitor is elsewhere in the app. */
type KeptSetup = { draft: WizardDraft; choice: AgentChoiceValue | null; ownUrl: string };

const MODES: readonly ConnectorMode[] = ["lead", "voice"];

function problemKey(p: DetailsProblem | null, field: DetailsProblem["field"]): string | null {
  return p && p.field === field ? `account.wizard.details.problem.${p.field}.${p.reason}` : null;
}

export function AgentWizard({ locale, numbersOpen, allowedPorts, resume, unfinished = null, supportEmail, supportUrl, voiceChoice, engineChoice = false, tips, sampleAgent, contract, numberCost = null, numberRefusal = null, numberCountries = null, agentMax = DEFAULT_CONNECTOR_LIMITS.trial, micFirst = false, accountId = null }: AgentWizardProps) {
  const t = useTranslations("Vox");
  const ids = useId();
  // The voices offered: the server's voiceChoice, through ONE function (components/vox/voices.ts).
  const voiceIds = voxPickableVoices(voiceChoice).map((v) => v.slug);
  // The app shell's rail re-reads after each successful write: the create, a step-1 change, a stored test, a claim (a no-op outside the shell).
  const refreshRail = useVoxRailRefresh();
  // The other pages (the agents list, on Back) re-read when the set-up CLOSES, if it wrote something: before that, the
  // re-read would render this page again, which turns into « limit reached » once the trial's agent exists.
  const close = useRef(() => {});
  const wrote = useRef(false);
  useEffect(() => {
    close.current = () => {
      if (wrote.current) refreshRail(true);
    };
  }, [refreshRail]);
  useEffect(() => () => close.current(), []);
  const onChanged = () => {
    wrote.current = true;
    refreshRail();
  };
  // Demo or own (AgentChoice). The own address typed so far is kept while the demo is chosen.
  const arrival = initialAgentChoice({ sampleAgent, resume });
  // Typed here before a Back, while no agent was created yet: put back over the same empty form (./unsaved-memory.ts).
  const unsavedKey = useMemo(() => ({ account: resume ? null : accountId, of: SETUP_UNSAVED }), [resume, accountId]);
  const emptyForm = JSON.stringify([arrival, voiceChoice?.current ?? null, voiceIds]);
  const [back] = useState(() => unsavedFor<KeptSetup>(unsavedKey, emptyForm));
  const [restored, setRestored] = useState(back !== null);
  const [choice, setChoice] = useState<AgentChoiceValue | null>(back ? back.choice : arrival);
  const [ownUrl, setOwnUrl] = useState(back?.ownUrl ?? "");
  const demo = choice === "demo";
  const w = useWizard({ writable: true, numbersOpen, allowedPorts, voiceIds, initialVoiceId: voiceChoice?.current ?? null, resume: resume ?? undefined, initialUrl: arrival === "demo" ? SAMPLE_AGENT_URL : undefined, restore: back?.draft, demoUrl: SAMPLE_AGENT_URL, numberRefusal, country: numberCountries?.defaultCountry, onChanged, accountId });
  const choose = (next: AgentChoiceValue) => {
    if (next === choice) return;
    if (next === "demo") setOwnUrl(w.draft.url);
    setChoice(next);
    w.setUrl(next === "demo" ? SAMPLE_AGENT_URL : ownUrl);
  };
  // Typed and not saved yet: leaving asks first, inside the app (LeaveGuard) and out of it (the browser).
  const unsaved = wizardUnsaved(w, SAMPLE_AGENT_URL);
  useLeaveWarning(unsaved);
  const typed = unsaved && !w.connector;
  if (restored && !typed) setRestored(false);
  useEffect(() => {
    if (typed) keepUnsaved(unsavedKey, emptyForm, { draft: w.draft, choice, ownUrl } satisfies KeptSetup);
    else forgetUnsaved(unsavedKey);
  }, [typed, unsavedKey, emptyForm, w.draft, choice, ownUrl]);
  const submitDetails = async () => {
    await w.submitDetails();
    // Created: said here too, the visitor may have left the page while it was.
    if (w.get().connector) forgetUnsaved(unsavedKey);
  };
  // « Les annuler »: the form as on arrival. The button goes with its line: the keyboard's place moves to the step's title.
  const startOver = () => {
    w.startOver();
    setChoice(arrival);
    setOwnUrl("");
    heading.current?.focus();
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const root = useRef<HTMLDivElement>(null);
  const created = useRef<HTMLParagraphElement>(null);
  // A resumed agent: the first proposal on arrival.
  const { propose } = w;
  useEffect(() => {
    if (resume && numbersOpen) void propose();
  }, [resume, numbersOpen, propose]);
  // An existing agent that just took its number: back to its page, which shows it (replace: « back » never returns here).
  const router = useRouter();
  const toast = useToast();
  const claimed = w.number.claimed;
  useEffect(() => {
    if (!resume || !claimed) return;
    toast("success", t("account.agent.numberChoice.taken", { number: formatPhone(claimed) }));
    router.replace(voxAgentHref(locale, resume.id));
    // Once per claim: the other values never change for a mounted wizard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimed]);
  // A new agent at its number step: the page takes that step's own address (?agent=<id>), so the browser's Back and a
  // reload come back HERE, not to an empty step 1 or to « 2 agents pendant l'essai ». Nothing is reloaded now.
  const newId = resume ? null : (w.connector?.id ?? null);
  useEffect(() => {
    if (w.step === "number" && newId && !claimed) window.history.replaceState(null, "", voxResumeHref(locale, newId));
  }, [w.step, newId, claimed, locale]);
  // Focus follows the step (not on the first render).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [w.step]);
  // A refused step 1: to the field that is wrong (its error is its description, so it is read out), wherever the button
  // is on the page; a refusal about no field: back to the button, under the sentence. Each refusal is a new object, so a
  // second press goes there again.
  const { problem } = w;
  useEffect(() => {
    if (!problem) return;
    const wrong = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const at = wrong?.getAttribute("role") === "radiogroup" ? wrong.querySelector<HTMLElement>("input") : wrong;
    (at ?? root.current?.querySelector<HTMLElement>("[data-next]"))?.focus();
  }, [problem]);
  // The number: « Prendre ce numéro » goes away with its card, taken or refused. Taken: to the number; refused: to the
  // button that offers others (the reason is announced beside it).
  const taken = useRef<HTMLDivElement>(null);
  const { claiming } = w.number;
  const wasClaiming = useRef(false);
  useEffect(() => {
    const ended = wasClaiming.current && !claiming;
    wasClaiming.current = claiming;
    if (!ended || (document.activeElement && document.activeElement !== document.body)) return;
    (taken.current ?? root.current?.querySelector<HTMLElement>("[data-another]"))?.focus();
  }, [claiming]);
  // The secret, shown once: the focus goes to its sentence, before « Copier » (the button it was on moved down).
  const { secret } = w;
  useEffect(() => {
    if (secret) created.current?.focus();
  }, [secret]);
  // Direction C: a check that appears AFTER the first paint draws itself
  // (DrawnCheck); the ones in the server HTML stay still. Child effects run
  // first, so on the first commit the checks see `settled` still off.
  const settled = useRef(false);
  useEffect(() => {
    settled.current = true;
  }, []);

  const ports = t("account.wizard.details.ports", { first: String(allowedPorts[0]), second: String(allowedPorts[1] ?? allowedPorts[0]) });
  const index = WIZARD_STEPS.indexOf(w.step);
  const testDone = wizardTestDone(w);
  const stepTitle = (s: WizardStep) => t(`account.wizard.steps.${s}`);

  const err = (field: DetailsProblem["field"]) => {
    const k = problemKey(w.problem, field);
    return k ? t(k, { ports, max: agentMax }) : null;
  };

  const details = () => {
    const nameErr = err("name");
    const urlErr = err("url");
    const urlReason = w.problem?.field === "url" ? w.problem.reason : null;
    const voiceErr = err("voice");
    const formErr = err("form");
    const locked = w.busy;
    // What to paste, and the no-code start page. With the choice on screen they sit in the address's own row, which opens
    // UNDER the choice: above the form, they pushed it down under the finger on a switch (25/12). The demo needs neither.
    const addressIntro = (
      <>
        <p className={choice ? "vx-wizard__note" : "vx-wizard__intro"}>{t("account.wizard.details.intro")}</p>
        <p className={choice ? "vx-wizard__note" : "vx-wizard__intro"} data-wizard-help>
          {t("account.wizard.details.helpQuestion")}{" "}
          <TextLink href={voxHref(locale, "start")}>{t("account.wizard.details.helpLink")}</TextLink>
        </p>
      </>
    );
    return (
      <>
        {unfinished && !w.connector ? (
          <p className="vx-note vx-account__readonly" data-unfinished>
            {t("account.wizard.details.unfinished", { name: unfinished.name })}{" "}
            <TextLink href={voxResumeHref(locale, unfinished.id)}>{t("account.wizard.details.unfinishedLink")}</TextLink>
          </p>
        ) : null}
        {choice ? null : addressIntro}
        <div className={contract ? "vx-wizard__split" : undefined} data-wizard-split={contract ? "details" : undefined}>
        <div className="vx-wizard__main">
        <Panel title={stepTitle("details")}>
          <PanelRow label={<label htmlFor={`${ids}-name`}>{t("account.wizard.details.name")}</label>}>
            <Input
              id={`${ids}-name`}
              value={w.draft.name}
              maxLength={CONNECTOR_NAME_MAX}
              autoComplete="off"
              disabled={locked}
              aria-describedby={`${ids}-name-help${nameErr ? ` ${ids}-name-err` : ""}`}
              aria-invalid={nameErr ? true : undefined}
              onChange={(ev) => w.setName(ev.target.value)}
            />
            <p className="vx-field__help" id={`${ids}-name-help`}>
              {t("account.wizard.details.nameHelp")}
            </p>
            {nameErr ? (
              <p className="vx-field__error" id={`${ids}-name-err`}>
                {nameErr}
              </p>
            ) : null}
          </PanelRow>
          {choice ? (
            <PanelRow label={<span id={`${ids}-choice-label`}>{t("account.agentChoice.title")}</span>}>
              <AgentChoice value={choice} onChange={choose} disabled={locked} labelledBy={`${ids}-choice-label`} />
              {demo && urlErr ? (
                <p className="vx-field__error">
                  {/* The customer typed no address: nothing for them to check. */}
                  {t("account.wizard.details.problem.url.demo")}
                </p>
              ) : null}
            </PanelRow>
          ) : null}
          {demo ? null : (
          <PanelRow
            label={
              <LabelTip label={<label htmlFor={`${ids}-url`}>{t("account.wizard.details.url")}</label>} tip={tips ? <InfoTip content={tips.address} topic="address" /> : null} />
            }
          >
            {choice ? addressIntro : null}
            <Input
              id={`${ids}-url`}
              mono
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              disabled={locked}
              value={w.draft.url}
              placeholder={t("account.wizard.details.urlPlaceholder")}
              aria-describedby={`${ids}-url-help${urlErr ? ` ${ids}-url-err` : ""}`}
              aria-invalid={urlErr ? true : undefined}
              onChange={(ev) => w.setUrl(ev.target.value)}
            />
            <p className="vx-field__help" id={`${ids}-url-help`}>
              {w.urlKept ? t("account.wizard.details.urlKept") : t("account.wizard.details.urlHelp", { ports })}
            </p>
            {urlErr ? (
              <p className="vx-field__error" id={`${ids}-url-err`}>
                {urlErr}
                <AddressHelp locale={locale} reason={urlReason} />
              </p>
            ) : null}
          </PanelRow>
          )}
          <PanelRow
            label={
              <LabelTip label={<label htmlFor={`${ids}-mode`}>{t("account.wizard.details.role")}</label>} tip={tips ? <InfoTip content={tips.role} topic="role" /> : null} />
            }
          >
            <Select
              id={`${ids}-mode`}
              value={w.draft.mode}
              disabled={locked}
              aria-describedby={`${ids}-mode-help`}
              onChange={(ev) => w.setMode(ev.target.value as ConnectorMode)}
              options={MODES.map((m) => ({ value: m, label: t(`roleOption.${m}`) }))}
            />
            <p className="vx-field__help" id={`${ids}-mode-help`}>
              {t("account.wizard.details.roleHelp")}
            </p>
          </PanelRow>
          {voiceChoice && voiceIds.length ? (
          <PanelRow label={<span id={`${ids}-voice-label`}>{t("account.wizard.details.voice")}</span>}>
            <VoicePicker
              idPrefix={ids}
              choice={voiceChoice}
              value={w.draft.voiceId}
              onChange={w.setVoice}
              disabled={locked}
              labelledBy={`${ids}-voice-label`}
              describedBy={`${ids}-voice-help ${ids}-voice-later${voiceErr ? ` ${ids}-voice-err` : ""}`}
              invalid={!!voiceErr}
            />
            <p className="vx-field__help" id={`${ids}-voice-help`}>
              {t(engineChoice ? "account.wizard.details.voiceHelpChoice" : "account.wizard.details.voiceHelp")}
            </p>
            <p className="vx-field__help" id={`${ids}-voice-later`} data-voice-later>
              {t("account.wizard.details.voiceLater")}
            </p>
            {voiceErr ? (
              <p className="vx-field__error" id={`${ids}-voice-err`}>
                {voiceErr}
              </p>
            ) : null}
          </PanelRow>
          ) : null}
          {w.secret ? (
            <PanelRow
              label={
                <LabelTip label={t("account.wizard.details.secret")} tip={tips ? <InfoTip content={tips.secret} topic="secret" /> : null} />
              }
            >
              <p className="vx-wizard__note" data-created ref={created} tabIndex={-1}>
                {t("account.wizard.details.created")}
              </p>
              <SecretField state="revealed" label={t("account.wizard.details.secret")} value={w.secret} labelHidden />
            </PanelRow>
          ) : null}
        </Panel>
        <p className={formErr ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-problem={w.problem ? `${w.problem.field}.${w.problem.reason}` : ""}>
          {formErr ?? (w.busy ? t(w.connector ? "account.wizard.details.saving" : "account.wizard.details.creating") : "")}
          <SignInAgain locale={locale} refused={w.problem?.field === "form" ? w.problem.reason : null} />
        </p>
        {createSeesPlan(w.problem) ? (
          // The trial's agents are all used: the offer is the way on (never « Activez »).
          <p className="vx-editor__line" data-see-plan>
            <TextLink href={voxHref(locale, "billing")}>{t("account.wizard.number.seePlan")}</TextLink>
          </p>
        ) : null}
        <div className="vx-editor__actions">
          <Button onClick={() => void submitDetails()} waiting={w.busy} data-next="details">
            {w.secret ? t("account.wizard.details.toTest") : t("account.wizard.details.continue")}
          </Button>
          <TextLink href={voxHref(locale, "agents")}>{t("account.wizard.back")}</TextLink>
        </div>
        </div>
        {contract ? (
          // Beside the form: what Tamara sends, what the agent answers (the contract facts, built on the server), as the kit's code blocks.
          // Not with the demo agent, which has « rien à installer » (25/12): their column stays, empty, so no field moves on a switch.
          <div className="vx-wizard__aside" data-wizard-contract="">
            {demo ? null : (
              <>
                <CodeBlock label={contract.sends.title}>{contract.sends.code}</CodeBlock>
                <CodeBlock label={contract.replies.title}>{contract.replies.code}</CodeBlock>
              </>
            )}
          </div>
        ) : null}
        </div>
      </>
    );
  };

  const testLine = () => {
    // The demo's own address or answer failed: never « votre agent… vérifiez ». A refusal (session, limit) keeps its sentence.
    if (demo && agentItselfFailed(w.test)) return t("account.wizard.details.problem.url.demo");
    const m = testStateMessage(w.test, locale);
    return m === null ? "" : t(m.key, m.values);
  };

  const test = () => {
    const done = w.test !== null && typeof w.test === "object" ? w.test : null;
    const passed = done?.kind === "ok";
    const failed = done !== null && done.kind !== "ok";
    const lead = testStepVariants(wizardTestSucceeded(w));
    return (
      <>
        <p className="vx-wizard__intro">{t("account.wizard.test.intro")}</p>
        <Panel title={stepTitle("test")}>
          <PanelRow label={t("account.wizard.test.label")}>
            <div className="vx-editor__line">
              <Button variant={lead.run} size="sm" onClick={() => void w.runTest(locale)} waiting={w.test === "running"} data-run-test>
                {w.test === null ? t("account.wizard.test.run") : t("account.wizard.test.again")}
              </Button>
            </div>
            <p
              className={failed ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"}
              role="status"
              data-test={w.test === null ? "" : typeof w.test === "string" ? w.test : w.test.kind}
            >
              {testLine()}
              <TestExchange test={w.test} demo={demo} />
              <SignInAgain locale={locale} refused={done?.kind === "refused" ? done.refused : null} />
            </p>
          </PanelRow>
        </Panel>
        {!passed ? (
          <p className="vx-note vx-wizard__why" data-why>
            {t("account.wizard.test.why")}
          </p>
        ) : null}
        <div className="vx-editor__actions">
          <Button variant={lead.next} onClick={() => void w.toNumber()} disabled={w.test === "running"} data-next="test">
            {t("account.wizard.test.next")}
          </Button>
          <Button variant="secondary" onClick={w.back}>
            {t("account.wizard.previous")}
          </Button>
        </div>
      </>
    );
  };

  const number = () => {
    const n = w.number;
    if (n.claimed) {
      const id = w.connector?.id;
      return (
        <Card title={t("account.wizard.number.claimed")} className="vx-wizard__done" data-claimed="">
          <div className="vx-wizard__num" ref={taken} tabIndex={-1} role="group" aria-label={t("account.wizard.number.claimed")}>
            <NumberCopy e164={n.claimed} big />
          </div>
          <p className="vx-wizard__intro">{t("account.wizard.number.claimedNote")}</p>
          <div className="vx-editor__actions">
            <Button href={`tel:${n.claimed}`} aria-label={t("account.wizard.number.callLabel", { number: formatPhone(n.claimed) })} data-call>
              {t("account.wizard.number.call")}
            </Button>
            {id ? <TextLink href={voxAgentHref(locale, id)}>{t("account.wizard.number.toAgent")}</TextLink> : null}
            <TextLink href={voxHref(locale, "agents")}>{t("account.wizard.number.toList")}</TextLink>
          </div>
        </Card>
      );
    }
    // VP 14/12: the « Numéros proposés » label only above drawn rows (the empty and error states have none);
    // the status sentence BEFORE the button; after a failed search the button says « Réessayer », the
    // empty state keeps « Voir d'autres numéros » (numberListLook).
    const look = numberListLook(n);
    // Several countries to choose from: an empty one says to try another.
    const elsewhere = look.statusKey === "none" && (numberCountries?.rows.filter((r) => r.reason === null).length ?? 0) > 1;
    const proposeLine = look.statusKey ? t(`account.wizard.number.${elsewhere ? "noneCountry" : look.statusKey}`, { digits: n.searchedContains ?? "", min: CONTAINS_MIN, max: CONTAINS_MAX }) : "";
    const canClaim = numbersOpen && !n.blocked && n.offerState === "ready" && !!n.offer;
    const canPropose = numbersOpen && !n.blocked && n.proposeError !== "numbers_off" && n.proposeError !== "write_off";
    const proposeStatus = (
      <p className="vx-editor__status" role="status" data-propose={n.proposeError ?? n.offerState}>
        {proposeLine}
        {look.statusKey?.startsWith("propose.") ? <SignInAgain locale={locale} refused={n.proposeError} /> : null}
      </p>
    );
    return (
      <>
        {/* « Attribuez-lui son numéro » only when one can be taken: a used trial says so, the panel below says why for the others. */}
        {resume && !numberRefusal ? <p className="vx-note vx-account__readonly">{t("account.wizard.number.resumed")}</p> : null}
        {resume && numberRefusal === "number_entitlement_trial_used" ? <p className="vx-note vx-account__readonly" data-number-used="">{t("account.agents.number.used")}</p> : null}
        {resume && resume.url && resume.url !== SAMPLE_AGENT_URL ? (
          // The secret was shown once, at the create: never again, only a new one from the agent's page.
          <p className="vx-note" data-secret-once>
            {t("account.wizard.number.secretOnce")} <TextLink href={voxAgentHref(locale, resume.id)}>{t("account.wizard.number.secretOnceLink")}</TextLink>
          </p>
        ) : null}
        {numberRefusal ? null : <p className="vx-wizard__intro">{t("account.wizard.number.intro")}</p>}
        {/* Only where both halves are true: the test can be run, and a number can be chosen afterwards. */}
        {micFirst && w.connector && numbersOpen && !n.blocked ? (
          <div className="vx-wizard__talk" data-mic-first="">
            <Button href={voxLiveTestHref(locale, w.connector.id)} variant="secondary">
              {t("account.wizard.number.talkFirst")}
            </Button>
            <p className="vx-note">{t("account.wizard.number.talkFirstNote")}</p>
          </div>
        ) : null}
        {!numbersOpen ? (
          <p className="vx-note vx-account__readonly" data-numbers="off">
            {t("account.wizard.number.off")}
          </p>
        ) : (
          <div className="vx-wizard__split" data-wizard-split="number">
            <div className="vx-wizard__main">
              <Panel title={stepTitle("number")}>
                {canPropose && numberCountries ? (
                  <PanelRow label={<label htmlFor={`${ids}-country`}>{t("account.wizard.number.countryPick.label")}</label>}>
                    <CountryPicker id={`${ids}-country`} rows={numberCountries.rows.map((r) => (r.reason === null && n.closed.includes(r.code) ? { ...r, reason: "unavailable" as const } : r))} value={n.country} disabled={n.claiming} ownMissing={numberCountries.ownCountryMissing} onChange={(code) => void w.setCountry(code)} />
                  </PanelRow>
                ) : null}
                {canPropose ? (
                  // « Contient » (#722): digits the number must carry; checked by the store before sending, then by the server.
                  <PanelRow label={<label htmlFor={`${ids}-contains`}>{t("account.wizard.number.contains.label")}</label>}>
                    <form
                      className="vx-wizard__contains"
                      data-number-contains
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        void w.propose();
                      }}
                    >
                      <Input
                        id={`${ids}-contains`}
                        mono
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={CONTAINS_MAX + 4}
                        value={n.contains}
                        // read-only, not disabled: the search is sent from here with Enter, and the focus stays
                        readOnly={n.claiming || n.offerState === "loading"}
                        aria-describedby={`${ids}-contains-help${n.containsInvalid ? ` ${ids}-contains-err` : ""}`}
                        aria-invalid={n.containsInvalid ? true : undefined}
                        onChange={(ev) => w.setContains(ev.target.value)}
                      />
                      <Button type="submit" variant="secondary" waiting={n.claiming || n.offerState === "loading"}>
                        {t("account.wizard.number.contains.search")}
                      </Button>
                    </form>
                    <p className="vx-field__help" id={`${ids}-contains-help`}>
                      {t(`account.wizard.number.contains.${dropsLeadingZero(n.country) ? "hintZero" : "hint"}`, { min: CONTAINS_MIN, max: CONTAINS_MAX })}
                    </p>
                    {n.containsInvalid ? (
                      <p className="vx-field__error" id={`${ids}-contains-err`}>
                        {t("account.wizard.number.contains.invalid", { min: CONTAINS_MIN, max: CONTAINS_MAX })}
                      </p>
                    ) : null}
                  </PanelRow>
                ) : null}
                <PanelRow label={look.labelShown ? <span id={`${ids}-numbers-label`}>{t("account.wizard.number.offer")}</span> : null} data-unlabelled={look.labelShown ? undefined : ""}>
                  <NumberList
                    name={`${ids}-number`}
                    labelledBy={`${ids}-numbers-label`}
                    offers={n.offers}
                    value={n.offer}
                    disabled={n.claiming || n.blocked}
                    onChoose={w.chooseOffer}
                    canMore={canPropose}
                    moreBusy={n.claiming || n.offerState === "loading"}
                    onMore={() => void w.propose()}
                    moreLabel={t(`account.wizard.number.${look.moreKey}`)}
                    status={proposeStatus}
                  />
                  <ClaimNotice locale={locale} claiming={n.claiming} claimError={n.claimError} supportEmail={supportEmail} supportUrl={supportUrl} />
                </PanelRow>
              </Panel>
            </div>
            {n.offer ? (
              <div className="vx-wizard__aside">
                <NumberSummary title={t("account.wizard.number.picked")} e164={n.offer} canTake={canClaim} taking={n.claiming} onTake={() => void w.claim()} takeLabel={t("account.wizard.number.take")} costLine={numberCost ? t(`account.wizard.number.cost.${numberCost}`) : null} />
              </div>
            ) : null}
          </div>
        )}
        <div className="vx-editor__actions">
          {resume ? null : (
            <Button variant="secondary" onClick={w.back} disabled={n.claiming}>
              {t("account.wizard.previous")}
            </Button>
          )}
          <TextLink href={voxHref(locale, "agents")}>{t("account.wizard.number.toList")}</TextLink>
        </div>
      </>
    );
  };

  return (
    <div className="vx-editor vx-wizard" data-step={w.step} ref={root}>
      {restored ? <UnsavedKept waiting={w.busy} onDiscard={startOver} /> : null}
      {numberRefusal && w.step !== "number" ? (
        // Said up front on steps 1 and 2 only (VP 14/12: the early warning); step 3 says it once, inside its card.
        <p className="vx-note vx-account__readonly" data-number-refusal-intro={numberRefusal}>
          {t(`account.wizard.number.claim.${numberRefusal}`)}
        </p>
      ) : null}
      <nav aria-label={t("account.wizard.stepsLabel")}>
        <ol className="vx-wizard__steps">
          {WIZARD_STEPS.map((s, i) => {
            // A step behind is done, EXCEPT "Testez" without a pass the server
            // stored for this agent (skipped, never run, failed): never a false check.
            const behind = i < index;
            const done = behind && (s !== "test" || testDone);
            const pending = behind && !done;
            return (
              <li key={s} aria-current={i === index ? "step" : undefined} data-done={done ? "" : undefined} data-pending={pending ? "" : undefined}>
                {/* A done step: the drawn check glyph (success = ultramarine + a check, never green). */}
                <span className="vx-wizard__k" aria-hidden="true">
                  {done ? <DrawnCheck armed={settled} /> : i + 1}
                </span>
                <span>
                  {stepTitle(s)}
                  {pending ? ` (${t("account.wizard.stepNotDone")})` : null}
                </span>
                {i === index ? <span className="vx-sr"> ({t("account.wizard.stepCurrent")})</span> : done ? <span className="vx-sr"> ({t("account.wizard.stepDone")})</span> : null}
              </li>
            );
          })}
        </ol>
      </nav>
      <h2 className="vx-account__title" ref={heading} tabIndex={-1}>
        <span className="vx-wizard__of">{t("account.wizard.stepOf", { n: index + 1, total: WIZARD_STEPS.length })}</span> {stepTitle(w.step)}
      </h2>
      {w.step === "details" ? details() : w.step === "test" ? test() : number()}
      <LeaveGuard active={unsaved} fresh={!w.connector} onLeave={() => forgetUnsaved(unsavedKey)} />
    </div>
  );
}
