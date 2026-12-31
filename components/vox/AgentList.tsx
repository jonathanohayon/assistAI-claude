// V5: "Mes agents" (C2 .app .agents, C3 look). A server component: it only
// draws the view the server decided (components/vox/agents.ts); the only
// client pieces are the kit's Pill and the number's copy button.
//   card   = the round avatar (or the initial), the name (the card's ONE link, to the agent's settings), the
//            Pill (four states + "À vérifier", never colour alone), the one
//            setup or unreachable line, the number in mono with "Copier"
//            beside it, outside the link (NEVER the admin's label), the
//            role, the last call;
//   add    = until the V6 wizard exists, "L'ajout d'agents ouvre bientôt."
//            in both write states, no button, no price; the price line only
//            ever comes with a working add control;
//   empty  = the kit's EmptyState (the signed-in home of an account with
//            no agent): the wizard button only when the wizard is usable,
//            else the reason line inside it; always /aide.
import Link from "next/link";

import { formatConnectorPrice } from "@/lib/connectors/list-view";

import { AgentAvatar } from "./AgentAvatar";
import type { CallsPausedCause } from "@/lib/calls-paused-kind";
import type { GraceAction } from "@/lib/grace-banner";

import type { NumberPromise, VoxAddView, VoxAgent, VoxAgentsView } from "./agents";
import { Button, TextLink } from "./Button";
import { EmptyState } from "./EmptyState";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { NumberCopy } from "./NumberCopy";
import { NumberReleasedNotice } from "./NumberReleasedNotice";
import { PausedNext } from "./PausedNext";
import { Pill } from "./Pill";
import { voxAgentHref, voxHref, voxLiveTestHref, voxResumeHref } from "./routes";
import { TrialDeferredLine } from "./TrialDeferredLine";
import { TrialReusedLine } from "./TrialReusedLine";
import { ZoneLine } from "./ZoneLine";

import { voxDate } from "./vox-date";

type T = ReturnType<typeof voxT>;

/** A date as the account pages write it (./vox-date.ts: the locale and the ACCOUNT's zone, passed in). */
export { voxDate };

export function agentName(a: Pick<VoxAgent, "name">, t: T): string {
  return a.name.trim() === "" ? t("account.agents.defaultName") : a.name;
}

/** A card whose number the paused trial released: « En pause » + « Voir votre offre ». */
function cardShowsPlan(agent: VoxAgent, numberReleased: boolean): boolean {
  return numberReleased && agent.numberLine === "none";
}

function AgentCard({
  agent,
  locale,
  timeZone,
  t,
  numberReleased,
  trialReused = false,
  canTakeNumber = false,
  trialNumberUsed = false,
  callsPaused = false,
  testCardTitle = null,
}: {
  agent: VoxAgent;
  locale: VoxLocale;
  timeZone: string;
  t: T;
  numberReleased: boolean;
  trialReused?: boolean;
  canTakeNumber?: boolean;
  /** The trial's one number is used: this card says so, and offers no number step (it could only refuse). */
  trialNumberUsed?: boolean;
  /** The account's calls are refused (the reason and the offer's link are above the list). */
  callsPaused?: boolean;
  /** The microphone test's card, by its own title; null = no such test on this site. */
  testCardTitle?: string | null;
}) {
  const name = agentName(agent, t);
  // VP 04/12: the paused trial released this card's number (detached first, so
  // numberLine "none"). « En pause », « Numéro libéré », one way on: the offer.
  // No « À terminer », no setup line, no « Reprendre » (the wizard's number
  // step would only refuse: the trial's one number is used).
  const released = cardShowsPlan(agent, numberReleased);
  // #567 (VP): a returning e-mail's account has no trial and no offer yet, so its
  // number step can only refuse. A card without its own number: « En pause »,
  // « Pas encore de numéro », no setup hint, no « Reprendre », no card action
  // (the page's one « Voir votre offre » sits right above the list).
  const reusedIdle = trialReused && !released && agent.numberLine === "none";
  // The account's calls are refused: no agent takes one, whatever its own state. One the customer switched off stays « Désactivé ».
  const refused = callsPaused && agent.pill !== "off";
  const paused = released || reusedIdle || refused;
  const numberUsed = trialNumberUsed && agent.setupLine === "no_number";
  // Without a number an agent can still be talked to at the microphone, where that test is served: a session that may
  // write (`resume`), calls not refused, an agent switched on. « It already answers » needs its last test to have passed.
  const canTalk = !!testCardTitle && agent.resume && agent.enabled && !paused;
  const answers = canTalk && agent.secretSet && agent.lastTestOk === true;
  return (
    <li className="vx-agent" data-agent={agent.id} data-pill={paused ? "paused" : agent.pill}>
      <div className="vx-agent__head">
        <div className="vx-agent__who">
          <AgentAvatar avatar={agent.avatar} name={name} alt={(n) => t("account.agent.avatar.alt", { n })} size="card" />
          <h3>
            <Link href={voxAgentHref(locale, agent.id)} className="vx-agent__link">
              {name}
            </Link>
          </h3>
        </div>
        {paused ? <Pill state="off" label={t("account.agents.paused")} /> : <Pill state={agent.state} />}
      </div>
      {/* M10 (VP 14/12): what the caller gets while the agent is unreachable depends on the role: in "lead"
          Tamara goes on alone (worker src/client-agent.ts:158-161), in "voice" she apologises (brain-mode.ts:299). */}
      {agent.unreachable && !paused ? <p className="vx-agent__warn">{t(`account.agents.unreachableByRole.${agent.mode}`)}</p> : null}
      {agent.setupLine && !paused ? <p className="vx-agent__warn">{t(numberUsed ? "account.agents.number.used" : answers ? "account.agents.answersByMic" : `account.agents.setup.${agent.setupLine}`)}</p> : null}
      {agent.numberLine === "own" && agent.number ? (
        <NumberCopy e164={agent.number} />
      ) : (
        <p className="vx-agent__sub" data-number-line={agent.numberLine}>
          {agent.numberLine === "main" ? t("account.agents.mainNumber") : released ? t("account.agents.numberReleased") : t("account.agents.noNumber")}
        </p>
      )}
      <p className="vx-agent__sub">{t(`roles.${agent.mode}`)}</p>
      <p className="vx-agent__sub">
        {agent.lastCallAt ? t("account.agents.lastCall", { when: voxDate(agent.lastCallAt, locale, timeZone) }) : t("account.agents.noCall")}
      </p>
      {released && !callsPaused ? (
        <p className="vx-agent__open" data-see-plan>
          <TextLink href={voxHref(locale, "billing")}>{t("account.wizard.number.seePlan")}</TextLink>
        </p>
      ) : (
        <>
          {canTalk ? (
            <p className="vx-agent__open" data-talk>
              <TextLink href={voxLiveTestHref(locale, agent.id)}>{testCardTitle}</TextLink>
            </p>
          ) : null}
          {agent.resume && !reusedIdle && !callsPaused && !numberUsed ? (
            <p className="vx-agent__open" data-resume>
              <TextLink href={voxResumeHref(locale, agent.id)}>{t(canTakeNumber ? "account.agent.numberChoice.choose" : "account.agents.resume")}</TextLink>
            </p>
          ) : null}
        </>
      )}
    </li>
  );
}

/** null = no line. The number is promised only when the account can really take one (numberPromise). */
function priceLine(add: Extract<VoxAddView, { kind: "add" }>, locale: VoxLocale, t: T, number: NumberPromise): string | null {
  if (number === "none") return null;
  if (number !== "included") return t(`account.agents.number.${number}`);
  return add.price ? t("account.agents.addPrice", { price: formatConnectorPrice(add.price, locale) }) : t("account.agents.addIncluded");
}

/** `button` false: the empty state already carries the add button (next to which this price line sits). */
/**
 * `paused` (VP 05/12): the trial is over (trial_paused): « L'ajout d'agents fait
 * partie de l'offre. », never « pendant l'essai ». A trial line (running or
 * paused) carries « Voir votre offre » → facturation, never « Activez »;
 * `planLink` false where the page already shows that link (the wizard's limit page).
 */
export function AddLine({
  add,
  locale,
  t,
  button = true,
  paused = false,
  planLink = true,
  number = "included",
}: {
  add: VoxAddView;
  locale: VoxLocale;
  t: T;
  button?: boolean;
  paused?: boolean;
  planLink?: boolean;
  number?: NumberPromise;
}) {
  switch (add.kind) {
    case "add": {
      const line = priceLine(add, locale, t, number);
      // The price line only ever shows WITH a working add control.
      return (
        <div className="vx-account__add" data-add="add">
          {button ? (
            <Button href={voxHref(locale, "newAgent")} size="sm">
              {t("account.agents.add")}
            </Button>
          ) : null}
          {line ? <p className="vx-note">{line}</p> : null}
        </div>
      );
    }
    case "trial":
      return (
        <div className="vx-account__add" data-add="trial" data-paused={paused ? "true" : undefined}>
          <p className="vx-note">{paused ? t("account.agents.trialPaused") : t("account.agents.trial", { max: add.max })}</p>
          {planLink ? (
            <p className="vx-note" data-see-plan>
              <TextLink href={voxHref(locale, "billing")}>{t("account.agents.seePlan")}</TextLink>
            </p>
          ) : null}
        </div>
      );
    case "max":
      return <p className="vx-note vx-account__add" data-add="max">{t("account.agents.max", { max: add.max })}</p>;
    case "soon":
      return <p className="vx-note vx-account__add" data-add="soon">{t("account.agents.soon")}</p>;
    default: {
      const never: never = add;
      return never;
    }
  }
}

/**
 * Task G: the empty state is the signed-in home of an account with no agent.
 * It leads to the wizard ONLY when the wizard is usable (add.kind "add");
 * otherwise its sentence says adding is not open and the reason line (soon /
 * trial / max) sits inside it, with no button. `numbersOpen` false (the
 * wizard works, its number step says numbers open soon): the sentence says
 * so instead of promising a number. A trial whose one number is used: the voice alone.
 */
function emptyBody(view: VoxAgentsView, numbersOpen: boolean, t: T, number: NumberPromise): string {
  if (view.add.kind !== "add") return t("account.agents.empty.bodyClosed");
  if (number === "used") return t("account.agents.empty.bodyNumberUsed");
  return numbersOpen ? t("account.agents.empty.body") : t("account.agents.empty.bodyNoNumbers");
}

/**
 * `trialReused` (#562, a returning e-mail's account, no trial of its own):
 * « Votre essai a déjà été utilisé avec cette adresse. » + « Voir votre
 * offre » under the bar, and no "pendant l'essai" add line. false → unchanged.
 * `trialDeferred` (VP 17/12, a boolean: the trial could not start yet): its own
 * line (TrialDeferredLine) in place of the reused line and of the paused add
 * line; its cards as a reused account's (« En pause », no « Reprendre »).
 */
export function AgentList({
  view,
  locale,
  timeZone,
  numbersOpen = true,
  numberReleased = false,
  paused = false,
  trialReused = false,
  trialDeferred = false,
  supportUrl = null,
  canTakeNumber = [],
  testCardTitle = null,
  trialNumberUsed = [],
  callsPaused = null,
  number = "included",
  pausedNext = null,
  sampleAgent = false,
}: {
  view: VoxAgentsView;
  locale: VoxLocale;
  /** F4: the account's display zone (the server's), for every time on the list. */
  timeZone: string;
  numbersOpen?: boolean;
  /** VP 04/12: the paused trial's number was released (the server's numberReleasedAtPause === true). */
  numberReleased?: boolean;
  /** VP 05/12: the trial is over (the server's trialPaused): the add line says adding is part of the plan. */
  paused?: boolean;
  /** #562: a returning e-mail's account. Its own line WINS over the paused add line (one « Voir votre offre »). */
  trialReused?: boolean;
  /** VP 17/12: the trial is deferred (a boolean, never the cause). Its line WINS over the reused and the paused add lines. */
  trialDeferred?: boolean;
  /** The support WhatsApp link (lib/support-contact.ts via the page's server, null while unset): the released notice's and the deferred line's link. */
  supportUrl?: string | null;
  /** The agents that can take a number now (the server's number-availability): « Choisir un numéro » in place of « Reprendre », same target. */
  canTakeNumber?: readonly string[];
  /** The microphone test's card title, only where that test exists. */
  testCardTitle?: string | null;
  /** The agents without a number whose trial has used its one number (the same read). */
  trialNumberUsed?: readonly string[];
  /** Why the account's calls are refused now (the calls' own gate); null = taken, or not known. */
  callsPaused?: CallsPausedCause | null;
  /** What the add line may say of the next agent's number (numberPromise). */
  number?: NumberPromise;
  /** What an account whose calls are refused can do next, on the empty list (the page's graceAction); null = nothing to offer. */
  pausedNext?: GraceAction;
  /** The demo agent is offered by the set-up (VOX_SAMPLE_AGENT_LIVE, read by the page). */
  sampleAgent?: boolean;
}) {
  const t = voxT(locale);
  // A deferred account is never « reused » (the loader forces it; kept here too: one line only).
  const reused = trialReused && !trialDeferred;
  const showAdd = !((reused || trialDeferred) && view.add.kind === "trial");
  // Said once, above the cards; an account with its own line (returning, deferred) keeps that one alone.
  const reason = callsPaused && view.kind === "list" && !reused && !trialDeferred ? callsPaused : null;
  return (
    <div className="vx-account" data-agents={view.kind} data-write={view.readOnly ? "off" : "on"}>
      <div className="vx-account__bar">
        <h2 className="vx-account__title">{t("account.agents.listLabel")}</h2>
        <span className="vx-account__count">{t("account.agents.count", { used: view.used, max: view.max })}</span>
      </div>
      {reason ? (
        <p className="vx-note vx-account__readonly" data-calls-paused={reason}>
          {t(`account.agents.callsPaused.${reason}`)} <TextLink href={voxHref(locale, "billing")}>{t("account.agents.seePlan")}</TextLink>
        </p>
      ) : null}
      {numberReleased ? <NumberReleasedNotice t={t} waUrl={supportUrl} /> : null}
      {view.readOnly ? (
        <p className="vx-note vx-account__readonly" data-readonly>
          {t("account.agents.readOnly")}
        </p>
      ) : null}
      {trialDeferred ? <TrialDeferredLine t={t} waUrl={supportUrl} /> : reused ? <TrialReusedLine t={t} locale={locale} /> : null}
      {view.kind === "empty" && callsPaused ? (
        // Calls refused and no agent: no invitation (it could take neither a number nor a call), the reason and the way on.
        <EmptyState
          title={t("account.agents.empty.title")}
          action={
            <div className="vx-acts">
              {numberReleased && supportUrl ? null : <PausedNext t={t} action={pausedNext} />}
              <TextLink href={voxHref(locale, "help")}>{t("account.agents.empty.help")}</TextLink>
            </div>
          }
        >
          {reused || trialDeferred ? null : t(`account.agents.empty.paused.${callsPaused}`)}
        </EmptyState>
      ) : view.kind === "empty" ? (
        <EmptyState
          title={t("account.agents.empty.title")}
          action={
            <>
              <div className="vx-acts">
                {view.add.kind === "add" ? (
                  <Button href={voxHref(locale, "newAgent")} size="sm">
                    {t("account.agents.add")}
                  </Button>
                ) : null}
                <TextLink href={voxHref(locale, "help")}>{t("account.agents.empty.help")}</TextLink>
              </div>
              {/* 25/12: a newcomer has nothing to connect yet; the set-up's first choice is the demo agent, ready to answer. */}
              {sampleAgent && view.add.kind === "add" ? (
                <p className="vx-note" data-start-demo="">
                  {t.rich("account.agents.empty.demo", { demo: (words) => <TextLink href={voxHref(locale, "newAgent")}>{words}</TextLink> })}
                </p>
              ) : null}
              {showAdd ? <AddLine add={view.add} locale={locale} t={t} button={false} paused={paused} number={number} /> : null}
            </>
          }
        >
          {emptyBody(view, numbersOpen, t, number)}
        </EmptyState>
      ) : (
        <ul className="vx-agents" aria-label={t("account.agents.listLabel")}>
          {view.agents.map((a) => (
            <AgentCard key={a.id} agent={a} locale={locale} timeZone={timeZone} t={t} numberReleased={numberReleased} trialReused={reused || trialDeferred} canTakeNumber={canTakeNumber.includes(a.id)} testCardTitle={testCardTitle} trialNumberUsed={trialNumberUsed.includes(a.id)} callsPaused={callsPaused !== null} />
          ))}
        </ul>
      )}
      {/* F4: the zone named ONCE for the list, when a card shows a time. */}
      {view.kind !== "empty" && view.agents.some((a) => a.lastCallAt) ? <ZoneLine zone={timeZone} t={t} /> : null}
      {/* « Voir votre offre » once per page: a released card already carries it → the add line keeps its sentence only;
          a reused account's own line replaces the add line (#567). */}
      {view.kind === "empty" || !showAdd ? null : (
        <AddLine add={view.add} locale={locale} t={t} paused={paused} planLink={!reason && !view.agents.some((a) => cardShowsPlan(a, numberReleased))} number={number} />
      )}
    </div>
  );
}
