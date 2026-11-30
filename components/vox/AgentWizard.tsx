"use client";

// V6: the add-agent wizard (C3 §2's steps, C2 .panel structure). The state,
// rules and requests are the headless store's
// (lib/connectors/client/wizard-store.ts); this file only draws them. It is
// only rendered when the server opened writes for this session and the
// account may add an agent (or resumes one left before its number): the
// read-only and can't-add pages carry no control at all (../render).
//   1 Donnez l'adresse: name, https address (the server's ports, handed
//     over), Tamara's role, the agent's voice ("Voix N", never a supplier
//     name; the engine stays the account's). Continuer creates the agent
//     WITHOUT a number and shows its secret ONCE (SecretField "revealed").
//   2 Testez: the result in words, never a duration; continuing without a
//     pass shows why it matters.
//   3 Son numéro: the number the API offers, "Prendre ce numéro" (the
//     store's one idempotency key per attempt), then the number big in mono
//     and "Appelez-le" (tel:). Numbers closed → one neutral line.
// Every refusal is one sentence from the copy, by kind: never a raw code.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import { useWizard } from "@/lib/connectors/client/use-wizard";
import { WIZARD_STEPS, type DetailsProblem, type WizardStep } from "@/lib/connectors/client/wizard-store";
import type { ConnectorMode } from "@/lib/connectors/types";
import { CONNECTOR_NAME_MAX } from "@/lib/connectors/validate";
import { formatPhone } from "@/lib/format-phone";
import { createSamplesList, type SamplesState } from "@/lib/voice/samples-client";

import { Button, TextLink } from "./Button";
import { Input, Select } from "./Field";
import type { VoxLocale } from "./locales";
import { NumberCopy } from "./NumberCopy";
import { Panel, PanelRow } from "./Panel";
import { voxAgentHref, voxHref } from "./routes";
import { SecretField } from "./SecretField";
import { VOX_VOICE_STYLE, voxPickableVoices } from "./voices";

export type AgentWizardProps = {
  locale: VoxLocale;
  /** CONNECTOR_NUMBERS gives this session a provider (the server's word). */
  numbersOpen: boolean;
  /** lib/net/safe-url.ts ALLOWED_PORTS (read on the server). */
  allowedPorts: readonly number[];
  /** An agent left before its number: straight to step 3. */
  resume: { id: string; name: string; mode: ConnectorMode } | null;
  /** The vox support conversation (components/vox/support.ts), built on the server. */
  supportHref: string;
  /** The voiceIds this account may use, from the server (undefined today: all six). */
  availableVoiceIds?: readonly string[];
};

const MODES: readonly ConnectorMode[] = ["lead", "voice"];
const SAMPLES_SERVER: SamplesState = { byKey: new Map(), loaded: false };

function problemKey(p: DetailsProblem | null, field: DetailsProblem["field"]): string | null {
  return p && p.field === field ? `account.wizard.details.problem.${p.field}.${p.reason}` : null;
}

export function AgentWizard({ locale, numbersOpen, allowedPorts, resume, supportHref, availableVoiceIds }: AgentWizardProps) {
  const t = useTranslations("Vox");
  const ids = useId();
  // The voices offered: ONE function decides (components/vox/voices.ts).
  const [voices] = useState(() => voxPickableVoices(availableVoiceIds));
  const w = useWizard({ writable: true, numbersOpen, allowedPorts, voiceIds: voices.map((v) => v.id), resume: resume ?? undefined });
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const [samples] = useState(() => createSamplesList());
  useSyncExternalStore(samples.subscribe, samples.get, () => SAMPLES_SERVER);
  useEffect(() => {
    void samples.load();
  }, [samples]);
  // A resumed agent: the first proposal on arrival.
  const { propose } = w;
  useEffect(() => {
    if (resume && numbersOpen) void propose();
  }, [resume, numbersOpen, propose]);
  // Focus follows the step (not on the first render).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus();
  }, [w.step]);

  const ports = t("account.wizard.details.ports", { first: String(allowedPorts[0]), second: String(allowedPorts[1] ?? allowedPorts[0]) });
  const index = WIZARD_STEPS.indexOf(w.step);
  const stepTitle = (s: WizardStep) => t(`account.wizard.steps.${s}`);
  const voiceLabel = (id: string) => {
    const v = voices.find((o) => o.id === id)!;
    return t("account.wizard.details.voiceOption", { n: v.number, gender: t(`account.wizard.details.gender.${v.gender}`) });
  };

  const err = (field: DetailsProblem["field"]) => {
    const k = problemKey(w.problem, field);
    return k ? t(k, { ports }) : null;
  };

  const details = () => {
    const nameErr = err("name");
    const urlErr = err("url");
    const voiceErr = err("voice");
    const formErr = err("form");
    const locked = w.busy;
    return (
      <>
        <p className="vx-wizard__intro">{t("account.wizard.details.intro")}</p>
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
          <PanelRow label={<label htmlFor={`${ids}-url`}>{t("account.wizard.details.url")}</label>}>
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
              </p>
            ) : null}
          </PanelRow>
          <PanelRow label={<label htmlFor={`${ids}-mode`}>{t("account.wizard.details.role")}</label>}>
            <Select
              id={`${ids}-mode`}
              value={w.draft.mode}
              disabled={locked}
              aria-describedby={`${ids}-mode-help`}
              onChange={(ev) => w.setMode(ev.target.value as ConnectorMode)}
              options={MODES.map((m) => ({ value: m, label: t(`roles.${m}`) }))}
            />
            <p className="vx-field__help" id={`${ids}-mode-help`}>
              {t("account.wizard.details.roleHelp")}
            </p>
          </PanelRow>
          <PanelRow label={<span id={`${ids}-voice-label`}>{t("account.wizard.details.voice")}</span>}>
            <div
              role="radiogroup"
              className="vx-voices"
              aria-labelledby={`${ids}-voice-label`}
              aria-describedby={`${ids}-voice-help ${ids}-voice-later${voiceErr ? ` ${ids}-voice-err` : ""}`}
              aria-invalid={voiceErr ? true : undefined}
            >
              {voices.map((v) => {
                const sample = samples.sampleFor(v.id, VOX_VOICE_STYLE, locale);
                return (
                  <div className="vx-voices__row" key={v.id} data-voice={v.number}>
                    <label className="vx-voices__choice">
                      <input
                        type="radio"
                        name={`${ids}-voice`}
                        value={String(v.number)}
                        checked={w.draft.voiceId === v.id}
                        disabled={locked}
                        onChange={() => w.setVoice(v.id)}
                      />
                      <span>{voiceLabel(v.id)}</span>
                    </label>
                    {sample ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={t("account.wizard.details.listenLabel", { n: v.number })}
                        onClick={() => {
                          const audio = new Audio(sample);
                          audio.addEventListener("error", () => samples.markMissing(sample), { once: true });
                          void audio.play().catch(() => undefined);
                        }}
                        data-listen={v.number}
                      >
                        {t("account.wizard.details.listen")}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <p className="vx-field__help" id={`${ids}-voice-help`}>
              {t("account.wizard.details.voiceHelp")}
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
          {w.secret ? (
            <PanelRow label={t("account.wizard.details.secret")}>
              <p className="vx-wizard__note" data-created>
                {t("account.wizard.details.created")}
              </p>
              <SecretField state="revealed" label={t("account.wizard.details.secret")} value={w.secret} labelHidden />
            </PanelRow>
          ) : null}
        </Panel>
        <p className={formErr ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-problem={w.problem ? `${w.problem.field}.${w.problem.reason}` : ""}>
          {formErr ?? (w.busy ? t(w.connector ? "account.wizard.details.saving" : "account.wizard.details.creating") : "")}
        </p>
        <div className="vx-editor__actions">
          <Button onClick={() => void w.submitDetails()} disabled={w.busy} data-next="details">
            {w.secret ? t("account.wizard.details.toTest") : t("account.wizard.details.continue")}
          </Button>
          <TextLink href={voxHref(locale, "agents")}>{t("account.wizard.back")}</TextLink>
        </div>
      </>
    );
  };

  const testLine = () => {
    const r = w.test;
    if (r === null) return "";
    if (r === "running") return t("account.agent.testing");
    if (r.kind === "ok") return t("account.agent.testResult.ok");
    if (r.kind === "failed") return t(`account.agent.testResult.${r.reason}`);
    return t(`account.agent.refused.${r.refused}`);
  };

  const test = () => {
    const passed = w.test !== null && w.test !== "running" && w.test.kind === "ok";
    const failed = w.test !== null && w.test !== "running" && w.test.kind !== "ok";
    return (
      <>
        <p className="vx-wizard__intro">{t("account.wizard.test.intro")}</p>
        <Panel title={stepTitle("test")}>
          <PanelRow label={t("account.wizard.test.label")}>
            <div className="vx-editor__line">
              <Button variant="secondary" size="sm" onClick={() => void w.runTest(locale)} disabled={w.test === "running"} data-run-test>
                {w.test === null ? t("account.wizard.test.run") : t("account.wizard.test.again")}
              </Button>
            </div>
            <p
              className={failed ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"}
              role="status"
              data-test={w.test === null ? "" : w.test === "running" ? "running" : w.test.kind}
            >
              {testLine()}
            </p>
          </PanelRow>
        </Panel>
        {!passed ? (
          <p className="vx-note vx-wizard__why" data-why>
            {t("account.wizard.test.why")}
          </p>
        ) : null}
        <div className="vx-editor__actions">
          <Button onClick={() => void w.toNumber()} disabled={w.test === "running"} data-next="test">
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
        <div className="vx-wizard__done" data-claimed>
          <p className="vx-wizard__intro">{t("account.wizard.number.claimed")}</p>
          <div className="vx-wizard__num">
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
        </div>
      );
    }
    const proposeLine = n.offerState === "loading" ? t("account.wizard.number.loading") : n.offerState === "none" ? t("account.wizard.number.none") : n.proposeError ? t(`account.wizard.number.propose.${n.proposeError}`) : "";
    const claimLine = n.claiming ? t("account.wizard.number.taking") : n.claimError ? t(`account.wizard.number.claim.${n.claimError}`) : "";
    const canClaim = numbersOpen && !n.blocked && n.offerState === "ready" && !!n.offer;
    const canPropose = numbersOpen && !n.blocked && n.proposeError !== "numbers_off" && n.proposeError !== "write_off";
    return (
      <>
        {resume ? <p className="vx-note vx-account__readonly">{t("account.wizard.number.resumed")}</p> : null}
        <p className="vx-wizard__intro">{t("account.wizard.number.intro")}</p>
        {!numbersOpen ? (
          <p className="vx-note vx-account__readonly" data-numbers="off">
            {t("account.wizard.number.off")}
          </p>
        ) : (
          <Panel title={stepTitle("number")}>
            <PanelRow label={t("account.wizard.number.offer")}>
              {n.offer ? (
                <span className="vx-agent__num vx-agent__num--big" dir="ltr" data-offer>
                  {formatPhone(n.offer)}
                </span>
              ) : null}
              <p className="vx-editor__status" role="status" data-propose={n.proposeError ?? n.offerState}>
                {proposeLine}
              </p>
              {canClaim || canPropose ? (
                <div className="vx-editor__line">
                  {canClaim ? (
                    <Button onClick={() => void w.claim()} disabled={n.claiming} data-claim>
                      {t("account.wizard.number.take")}
                    </Button>
                  ) : null}
                  {canPropose ? (
                    <Button variant="secondary" size="sm" onClick={() => void w.propose()} disabled={n.claiming || n.offerState === "loading"} data-another>
                      {t("account.wizard.number.another")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <p className={n.claimError ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-claim-error={n.claimError ?? ""}>
                {claimLine}
              </p>
              {n.claimError === "number_wrong_site" ? (
                // This account can't take a number here: no retry, only the way to reach us.
                <p className="vx-editor__line" data-support>
                  <a className="vx-lnk" href={supportHref} target="_blank" rel="noopener noreferrer">
                    {t("activate.whatsapp")}
                  </a>
                </p>
              ) : null}
            </PanelRow>
          </Panel>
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
    <div className="vx-editor vx-wizard" data-step={w.step}>
      <nav aria-label={t("account.wizard.stepsLabel")}>
        <ol className="vx-wizard__steps">
          {WIZARD_STEPS.map((s, i) => (
            <li key={s} aria-current={i === index ? "step" : undefined} data-done={i < index ? "" : undefined}>
              {/* A done step: the check glyph (success = ultramarine + a check, never green). */}
              <span className="vx-wizard__k" aria-hidden="true">
                {i < index ? "✓" : i + 1}
              </span>
              <span>{stepTitle(s)}</span>
              {i === index ? <span className="vx-sr"> ({t("account.wizard.stepCurrent")})</span> : i < index ? <span className="vx-sr"> ({t("account.wizard.stepDone")})</span> : null}
            </li>
          ))}
        </ol>
      </nav>
      <h2 className="vx-account__title" ref={heading} tabIndex={-1}>
        <span className="vx-wizard__of">{t("account.wizard.stepOf", { n: index + 1, total: WIZARD_STEPS.length })}</span> {stepTitle(w.step)}
      </h2>
      {w.step === "details" ? details() : w.step === "test" ? test() : number()}
    </div>
  );
}
