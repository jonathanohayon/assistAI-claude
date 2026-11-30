// V5: the two customer-space pages over injected dependencies (the page
// files pass the real ones; the tests pass mocks). SERVER ONLY.
import { notFound } from "next/navigation";

import { AgentEditor } from "@/components/vox/AgentEditor";
import { AddLine, AgentList, agentName, voxDate } from "@/components/vox/AgentList";
import { AgentWizard } from "@/components/vox/AgentWizard";
import { TextLink } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import { voxHref } from "@/components/vox/routes";
import { voxSupportHref } from "@/components/vox/support";
import { PageHead } from "@/components/vox/Section";

import { requireVox } from "../guard";
import { loadVoxAccount, type VoxAccountDeps } from "./account-source";
import { loadVoxWizard } from "./wizard-source";

export async function renderAgentsPage(locale: string, deps: VoxAccountDeps) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const { view } = await loadVoxAccount(l, deps);
  return (
    <>
      <PageHead label={t("account.rail")} title={t("account.agents.h1")} lede={t("account.agents.lede")} />
      <div className="vx-wrap vx-account__wrap">
        <AgentList view={view} locale={l} />
      </div>
    </>
  );
}

/**
 * V6: the add-agent wizard (/compte/agents/nouveau[?agent=<id>]). Read-only
 * and can't-add pages: V5's line and a back link, zero controls.
 */
export async function renderWizardPage(locale: string, deps: VoxAccountDeps, resumeId: string | null) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const w = await loadVoxWizard(l, deps, resumeId);
  const back = (
    <div className="vx-wrap vx-account__back">
      <TextLink href={voxHref(l, "agents")}>{t("account.wizard.back")}</TextLink>
    </div>
  );
  const head = <PageHead label={t("account.rail")} title={t("account.wizard.h1")} lede={w.kind === "wizard" ? t("account.wizard.lede") : undefined} />;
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
              <AddLine add={w.add} locale={l} t={t} />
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
        <AgentWizard locale={l} numbersOpen={w.numbersOpen} allowedPorts={w.allowedPorts} resume={w.resume} supportHref={voxSupportHref(t("activate.greeting"))} availableVoiceIds={w.availableVoiceIds} />
      </div>
    </>
  );
}

export async function renderAgentPage(locale: string, id: string, deps: VoxAccountDeps) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const { view, access } = await loadVoxAccount(l, deps);
  const agent = view.agents.find((a) => a.id === id);
  if (!agent) notFound();
  return (
    <>
      <div className="vx-wrap vx-account__back">
        <TextLink href={voxHref(l, "agents")}>{t("account.agent.back")}</TextLink>
      </div>
      <PageHead label={t("account.rail")} title={agentName(agent, t)} />
      <div className="vx-wrap vx-account__wrap">
        <AgentEditor
          locale={l}
          agent={agent}
          write={access.write}
          lastCallText={agent.lastCallAt ? voxDate(agent.lastCallAt, l) : null}
          lastTestText={agent.lastTestAt ? voxDate(agent.lastTestAt, l) : null}
        />
      </div>
    </>
  );
}
