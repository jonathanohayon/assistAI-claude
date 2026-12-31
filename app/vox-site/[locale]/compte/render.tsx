// V5: the two customer-space pages over injected dependencies (the page
// files pass the real ones; the tests pass mocks). SERVER ONLY.
import { VoxGraceBanner } from "./billing-render";
import { voxOrdersOn } from "../pricing-source";
import { notFound } from "next/navigation";

import { AccountNav } from "@/components/vox/AccountNav";
import { AgentEditor } from "@/components/vox/AgentEditor";
import { AddLine, AgentList, voxDate } from "@/components/vox/AgentList";
import { AgentWizard } from "@/components/vox/AgentWizard";
import { Button, TextLink } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import { NumberChoice } from "@/components/vox/NumberChoice";
import { voxHref } from "@/components/vox/routes";
import { voxSupportHref } from "@/components/vox/support";
import { voxTrialReused } from "@/components/vox/trial-reused";
import { voxTrialDeferred } from "@/components/vox/trial-deferred";
import { voxTestCardTitle } from "@/components/vox/test-card-title";
import { TrialDeferredLine } from "@/components/vox/TrialDeferredLine";
import { TrialReusedLine } from "@/components/vox/TrialReusedLine";
import { VoxVoiceSection } from "@/components/voice-module-adapters/VoxVoiceSection";
import { numberPromise } from "@/components/vox/agents";
import { voxVoiceChoiceView } from "@/components/vox/voices";
import { voiceSlug } from "@/lib/voice/voice-label";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";
import { toBrowserView, type ConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { voxAccountHeadLabel } from "@/components/vox/app-shell-switch";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { PageHead } from "@/components/vox/Section";
import { ZoneLine } from "@/components/vox/ZoneLine";
import { connectorNumbersOpen } from "@/lib/connectors/numbers-switch";
import { graceAction, testAccountAction } from "@/lib/grace-banner";
import { voxMicTestEnabled } from "@/lib/live-test/voice-test";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { voxSupportEmail } from "@/lib/vox-support-email";

import { requireVox } from "../guard";
import { voxAgentDocLinks, voxAgentTips, voxWizardContract } from "./agent-tips";
import { VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";
import { loadVoxAccount, type VoxAccountDeps } from "./account-source";
import { loadVoxWizard, wizardNumberStanding } from "./wizard-source";

/** `shell`: the app shell switch (default: the code switch; the routes pass nothing, the tests pass both values). */
export async function renderAgentsPage(locale: string, deps: VoxAccountDeps, shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const account = await loadVoxAccount(l, deps);
  const { view, userId, isAdmin, timeZone, numberReleasedAtPause, trialPaused, callsPaused, expiredGrace, page } = account;
  // One read for the whole list, only when a card offers its number step; a failed read keeps « Reprendre ».
  const availabilities =
    deps.loadNumberAvailabilities && view.agents.some((a) => a.resume)
      ? await Promise.resolve(deps.loadNumberAvailabilities({ userId, sessionIsAdmin: isAdmin })).catch(() => null)
      : null;
  const canTakeNumber = view.agents.filter((a) => availabilities?.[a.id]?.ok === true).map((a) => a.id);
  const trialNumberUsed = view.agents.filter((a) => {
    const answer = availabilities?.[a.id];
    return answer?.ok === false && answer.reason === "trial_number_used";
  }).map((a) => a.id);
  // Task G: CONNECTOR_NUMBERS read HERE with the wizard's own rule
  // (wizard-source.ts); the empty state gets the boolean only.
  const numbersOpen = connectorNumbersOpen(isAdmin, deps.env);
  // « Numéro inclus » only when it is: asked of the claim's own gate, for a trial that may add an agent.
  const standing = view.add.kind === "add" && page.limits.inTrial ? await wizardNumberStanding(userId, numbersOpen, deps) : null;
  const number = numberPromise({ inTrial: page.limits.inTrial, callsPaused, refusal: standing?.refusal ?? null, ownLine: voxTrialReused(account) || voxTrialDeferred(account) });
  return (
    <>
      <PageHead label={voxAccountHeadLabel(t, shell)} title={t("account.agents.h1")} lede={t("account.agents.lede")} />
      <AccountNav locale={l} current="agents" shell={shell} />
      <div className="vx-wrap vx-account__wrap">
        {/* VP 18/12: an expired PAID subscription in its grace: the banner where the owner lands too. */}
        <VoxGraceBanner
          grace={expiredGrace}
          timeZone={timeZone}
          ordersOn={voxOrdersOn(deps.env)}
          supportUrl={supportWhatsappUrl("vox", l, deps.env)}
          onBilling={false}
          locale={l}
          t={t}
        />
        {/* VP 04/12: where a paused account lands; strictly true. #562: a reused account's own line wins over the paused add line. */}
        <AgentList
          view={view}
          locale={l}
          timeZone={timeZone}
          numbersOpen={numbersOpen}
          numberReleased={numberReleasedAtPause === true}
          paused={trialPaused === true}
          trialReused={voxTrialReused(account)}
          trialDeferred={voxTrialDeferred(account)}
          canTakeNumber={canTakeNumber}
          testCardTitle={voxMicTestEnabled(deps.env) ? voxTestCardTitle(l) : null}
          trialNumberUsed={trialNumberUsed}
          callsPaused={callsPaused}
          number={number}
          sampleAgent={VOX_SAMPLE_AGENT_LIVE}
          pausedNext={graceAction(voxOrdersOn(deps.env), voxHref(l, "billing"), supportWhatsappUrl("vox", l, deps.env) ?? voxSupportHref(t("activate.greeting"), voxSupportEmail(deps.env)))}
          supportUrl={supportWhatsappUrl("vox", l, deps.env)}
        />
      </div>
    </>
  );
}

/**
 * V6: the add-agent wizard (/compte/agents/nouveau[?agent=<id>]). Read-only
 * and can't-add pages: V5's line and a back link, zero controls.
 */
export async function renderWizardPage(locale: string, deps: VoxAccountDeps, resumeId: string | null, shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const w = await loadVoxWizard(l, deps, resumeId);
  // #562: a returning e-mail's account has no trial: its sentence + « Voir votre offre », never a trial promise.
  // VP 17/12: a deferred trial (a boolean here: the cause stays in the loader) → its line in place of the reused / paused ones.
  const deferred = voxTrialDeferred(w);
  const reused = voxTrialReused(w) && !deferred;
  const supportUrl = supportWhatsappUrl("vox", l, deps.env);
  // The microphone test is refused by the calls' own account rule, and for an agent switched off: no invitation to it then.
  const micFirst = voxMicTestEnabled(deps.env) && w.callsServed && !reused && !deferred && !(w.kind === "wizard" && w.resume?.enabled === false);
  const back = (
    <div className="vx-wrap vx-account__back">
      <TextLink href={voxHref(l, "agents")}>{t("account.wizard.back")}</TextLink>
    </div>
  );
  const head = <PageHead label={voxAccountHeadLabel(t, shell)} title={t("account.wizard.h1")} lede={w.kind === "wizard" && !reused && !deferred ? t(w.numberCost === "trial" && w.callsServed ? "account.wizard.ledeTrial" : "account.wizard.lede") : undefined} />;
  if (w.kind !== "wizard") {
    return (
      <>
        {back}
        {head}
        <div className="vx-wrap vx-account__wrap">
          <div className="vx-account" data-wizard={w.kind}>
            {w.kind === "read_only" ? (
              <p className="vx-note vx-account__readonly" data-readonly>
                {t("account.agents.readOnly")}
              </p>
            ) : (
              <>
                {/* #562: a reused account at the trial cap: its sentence + « Voir votre offre », never "pendant l'essai". */}
                {deferred && w.add.kind === "trial" ? (
                  <TrialDeferredLine t={t} waUrl={supportUrl} />
                ) : reused && w.add.kind === "trial" ? (
                  <TrialReusedLine t={t} locale={l} />
                ) : <AddLine add={w.add} locale={l} t={t} paused={w.paused === true} planLink={false} />}
                {/* Never a dead end: at the trial limit, back to the agent and to the offer;
                    at the paid maximum, the offer (the back link is the list). */}
                {w.add.kind === "trial" || w.add.kind === "max" ? (
                  <div className="vx-editor__actions" data-limit-ways={w.add.kind}>
                    {w.add.kind === "trial" && w.existingHref ? (
                      <Button href={w.existingHref} size="sm" data-limit-resume>
                        {t("account.agents.resumeYours")}
                      </Button>
                    ) : null}
                    {/* The reused line already carries « Voir votre offre »; the deferred line pushes no plan. */}
                    {(reused || deferred) && w.add.kind === "trial" ? null : <TextLink href={voxHref(l, "billing")}>{t("account.agents.seePlan")}</TextLink>}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      {back}
      {head}
      <div className="vx-wrap vx-account__wrap">
        {deferred ? <TrialDeferredLine t={t} waUrl={supportUrl} /> : reused ? <TrialReusedLine t={t} locale={l} /> : null}
        {/* One wizard per agent: « Continuer avec cet agent » changes ?agent= on the SAME page, and without the key React would keep the empty step 1. */}
        <AgentWizard key={w.resume?.id ?? "new"} locale={l} micFirst={micFirst} numbersOpen={w.numbersOpen} allowedPorts={w.allowedPorts} resume={w.resume} unfinished={w.unfinished} supportEmail={voxSupportEmail(deps.env)} supportUrl={supportWhatsappUrl("vox", l, deps.env)} voiceChoice={w.voiceChoice} engineChoice={voxEngineChoiceEnabled(deps.env)} tips={voxAgentTips(l, { sampleAgent: VOX_SAMPLE_AGENT_LIVE })} sampleAgent={VOX_SAMPLE_AGENT_LIVE} contract={voxWizardContract(l)} numberCost={w.numberCost} numberRefusal={w.numberRefusal} numberCountries={w.numberCountries} agentMax={w.agentMax} accountId={w.userId} />
      </div>
    </>
  );
}

/**
 * « Écouter »'s sample map for the block (SERVER ONLY): per call language of
 * the view, that language's offered voices on the engine a call in it is
 * served on; M3, the same for every engine option (byOption); plus, as
 * before, the server voiceChoice's voices on the current engine. Merged
 * voice → language → url, keyed by the voice's SLUG (issue #666: the page
 * never gets our ids; the server's voiceChoice, by id, is read here only).
 * A failed read → none (no button).
 */
export async function voiceSamplesForView(
  view: ConnectorVoiceView,
  voiceChoice: { options: readonly { id: string }[] } | null,
  isAdmin: boolean,
  load: NonNullable<VoxAccountDeps["loadVoiceSamples"]>,
): Promise<VoiceSampleUrls> {
  const reads: Promise<VoiceSampleUrls>[] = [];
  if (voiceChoice) reads.push(load(view.engine, voiceChoice.options.map((o) => o.id), view.display.languages.map((l) => l.code), isAdmin));
  for (const [lang, entry] of Object.entries(view.byLanguage ?? {})) {
    const served = view.served?.[lang as keyof NonNullable<ConnectorVoiceView["served"]>];
    if (entry && served) reads.push(load(served.engine, entry.voices.map((v) => v.id), [lang], isAdmin));
  }
  // M3: every engine option's voices × that option's languages, on the engine that option serves the language on
  // (servedByOption, server-only), so « Écouter » works after an engine switch. Catalogue ids are per engine, so the
  // one voiceId → language → url map holds them all.
  for (const [key, option] of Object.entries(view.byOption ?? {})) {
    for (const [lang, entry] of Object.entries(option.byLanguage ?? {})) {
      const served = view.servedByOption?.[key]?.[lang as keyof NonNullable<ConnectorVoiceView["served"]>];
      if (entry && served) reads.push(load(served.engine, entry.voices.map((v) => v.id), [lang], isAdmin));
    }
  }
  const out: VoiceSampleUrls = {};
  for (const r of await Promise.all(reads.map((p) => p.catch(() => ({}) as VoiceSampleUrls)))) {
    for (const [id, urls] of Object.entries(r)) {
      const slug = voiceSlug(id);
      out[slug] = { ...out[slug], ...urls };
    }
  }
  return out;
}

export async function renderAgentPage(locale: string, id: string, deps: VoxAccountDeps, shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const account = await loadVoxAccount(l, deps);
  const { view, access, userId, timeZone, isAdmin, callsPaused } = account;
  // The reason the calls are refused, in this account's own words (a returning or a deferred account has its own line).
  const callsPausedKey = !callsPaused ? null : voxTrialDeferred(account) ? "account.trialDeferred.lineNoContact" : voxTrialReused(account) ? "account.trialReused.line" : `account.agent.callsPaused.${callsPaused}`;
  // The calls card's no-number line: CONNECTOR_NUMBERS with the wizard's own rule (as the agents page).
  const numbersOpen = connectorNumbersOpen(isAdmin, deps.env);
  const agent = view.agents.find((a) => a.id === id);
  if (!agent) notFound();
  // B7 + #483, read on the server: the saved address and this agent's voice choice.
  // « Voix et style »: the connector's voice view (a real connector only; a legacy card has none).
  const viewer = isAdmin ? "admin" : "tenant";
  const [detail, choice, voiceView, availability] = await Promise.all([
    deps.loadDetail ? deps.loadDetail(userId, agent.id) : null,
    deps.loadVoiceChoice ? deps.loadVoiceChoice(userId, agent.derived ? null : agent.id) : null,
    deps.loadVoiceView && !agent.derived ? deps.loadVoiceView(userId, agent.id, viewer).catch(() => null) : null,
    // Only an agent without a number, where the page can act on it; a failed read never breaks the page.
    agent.numberLine === "none" && access.write && deps.loadNumberAvailability
      ? Promise.resolve(deps.loadNumberAvailability({ userId, sessionIsAdmin: isAdmin }, agent.id)).catch(() => null)
      : null,
  ]);
  const numberChoice = availability
    ? {
        ok: availability.ok,
        ...(availability.ok ? {} : { reason: availability.reason }),
        row: (
          <NumberChoice
            locale={l}
            agentId={agent.id}
            availability={availability}
            planAction={graceAction(voxOrdersOn(deps.env), voxHref(l, "billing"), supportWhatsappUrl("vox", l, deps.env) ?? voxSupportHref(t("activate.greeting"), voxSupportEmail(deps.env)))}
          />
        ),
      }
    : undefined;
  const voiceChoice = voxVoiceChoiceView(choice);
  // The block owns the voice when it shows (one voice picker per page); otherwise the editor keeps its row.
  const block = voiceView && voiceView.profile ? voiceView : null;
  // « Écouter »: the listed voices' samples, per offered call language, on the engine a call in THAT language
  // is served on (#598: view.byLanguage[lang].voices on view.served[lang]); URLs only. The full view
  // (engines, models) stays HERE: the block receives toBrowserView(view) only.
  const samples = block && deps.loadVoiceSamples ? await voiceSamplesForView(block, choice, isAdmin, deps.loadVoiceSamples) : {};
  const canWrite = access.write && !(agent.derived && !agent.enabled);
  // « Tester au micro » (the mic route, POST /api/vox/mic-session): ONLY behind the server switch
  // VOX_MIC_TEST=on (the route's own reader: ONE source), for a session that may write. This page and the route both serve the
  // SESSION's own account only (loadVoxAccount: no asUserId), an admin's too: a customer's agent is a 404 on both. VP 16/12: the mic card lives INSIDE the voice module
  // (its capability micTest; the transport is the mic adapter's). Switch unset → no mic anywhere on the page.
  const mic = block && voxMicTestEnabled(deps.env) && canWrite;
  // A mic test refused for the account's state (trial over, subscription expired): the plans when online payment is
  // open, else the support contact (WhatsApp, else e-mail), else no link.
  const testAction = testAccountAction(
    voxOrdersOn(deps.env),
    voxHref(l, "billing"),
    supportWhatsappUrl("vox", l, deps.env) ?? voxSupportHref(t("activate.greeting"), voxSupportEmail(deps.env)),
  );
  // M3: the « Moteur vocal » row mounts as the FIRST row of « Voix et style » ONLY with VOX_ENGINE_CHOICE=on (the ONE
  // reader) AND a view carrying the engine choice; off, the props are exactly today's (no engineChoiceOn key).
  const browserView = block ? toBrowserView(block, "vox") : null;
  const engineRow = !!browserView?.engineChoice && !!browserView.byOption && voxEngineChoiceEnabled(deps.env);
  const blockProps = block
    ? {
        locale: l,
        connectorId: agent.id,
        accountId: userId,
        target: isAdmin ? ({ viewer: "admin", userId } as const) : ({ viewer: "tenant" } as const),
        view: browserView!,
        voiceChoice,
        samples,
        write: canWrite,
        ...(engineRow ? { engineChoiceOn: true as const } : {}),
      }
    : null;
  return (
    <>
      <div className="vx-wrap vx-account__back">
        <TextLink href={voxHref(l, "agents")}>{t("account.agent.back")}</TextLink>
      </div>
      {/* VP 14/12: the agent's name is the h1 of the editor's ultramarine header card. */}
      <PageHead label={voxAccountHeadLabel(t, shell)} />
      <div className="vx-wrap vx-account__wrap">
        <AgentEditor
          locale={l}
          timeZone={timeZone}
          agent={agent}
          write={access.write}
          accountId={userId}
          allowedPorts={[...ALLOWED_PORTS]}
          lastCallText={agent.lastCallAt ? voxDate(agent.lastCallAt, l, timeZone) : null}
          lastTestText={agent.lastTestAt ? voxDate(agent.lastTestAt, l, timeZone) : null}
          savedUrl={detail?.url ? detail.url : null}
          {...(detail ? { secretNeverShown: detail.secretNeverShown } : {})}
          voiceChoice={block ? null : voiceChoice}
          {...(engineRow ? { engineInVoiceStyle: true } : {})}
          tips={voxAgentTips(l, { sampleAgent: VOX_SAMPLE_AGENT_LIVE })}
          sampleAgent={VOX_SAMPLE_AGENT_LIVE}
          voiceStyle={blockProps ? <VoxVoiceSection {...blockProps} {...(mic ? { micTest: true, timeZone, testAccountAction: testAction } : {})} /> : undefined}
          {...(mic ? { micOn: true, testCardTitle: voxTestCardTitle(l) } : {})}
          docLinks={voxAgentDocLinks(l)}
          numbersOpen={numbersOpen}
          callsPausedKey={callsPausedKey}
          trialNumber={account.page.limits.inTrial}
          {...(numberChoice ? { numberChoice } : {})}
        />
        {/* F4: the zone of the last call / last test, named once. */}
        {agent.lastCallAt || agent.lastTestAt ? <ZoneLine zone={timeZone} t={t} /> : null}
      </div>
    </>
  );
}
