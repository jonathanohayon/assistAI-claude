// V5: the two customer-space pages over injected dependencies (the page
// files pass the real ones; the tests pass mocks). SERVER ONLY.
import { notFound } from "next/navigation";

import { AccountNav } from "@/components/vox/AccountNav";
import { AgentEditor } from "@/components/vox/AgentEditor";
import { AgentList, agentName, voxDate } from "@/components/vox/AgentList";
import { TextLink } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import { voxHref } from "@/components/vox/routes";
import { PageHead } from "@/components/vox/Section";

import { requireVox } from "../guard";
import { loadVoxAccount, type VoxAccountDeps } from "./account-source";

export async function renderAgentsPage(locale: string, deps: VoxAccountDeps) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const { view } = await loadVoxAccount(l, deps);
  return (
    <>
      <PageHead label={t("account.rail")} title={t("account.agents.h1")} lede={t("account.agents.lede")} />
      <AccountNav locale={l} current="agents" />
      <div className="vx-wrap vx-account__wrap">
        <AgentList view={view} locale={l} />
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
