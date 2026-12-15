// #725 SKETCH ONLY: one agent's page inside the left-rail shell, over the MOCK
// account (no DB, no session). ?id=<mock id> (default: the first agent), ?doc, ?rail as the list.
import { voxDate } from "@/components/vox/AgentList";
import { AgentEditor } from "@/components/vox/AgentEditor";
import { TextLink } from "@/components/vox/Button";
import { voxT } from "@/components/vox/i18n";
import { VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";

import { requireVox } from "../../../guard";
import { voxAgentDocLinks, voxAgentTips } from "../../agent-tips";
import { AppShell } from "../AppShell";
import { docPlacementOf, railStartOf, SKETCH_TIME_ZONE, SKETCH_VIEW } from "../mock";
import { sketchHomeHref, sketchShellProps } from "../shell-props";

export default async function SketchAgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const locale = await requireVox((await params).locale);
  const q = await searchParams;
  const t = voxT(locale);
  const agent = SKETCH_VIEW.agents.find((a) => a.id === q.id) ?? SKETCH_VIEW.agents[0];
  const doc = docPlacementOf(q.doc);
  const shell = sketchShellProps(locale, { current: "agents", currentAgentId: agent.id, doc, railStart: railStartOf(q.rail) });
  return (
    <AppShell {...shell}>
      {/* The agent's name is the h1 of the editor's header card (as today); one back link, no second nav row. */}
      <p className="vx-app__crumb">
        <TextLink href={sketchHomeHref(locale, doc)}>{t("account.agent.back")}</TextLink>
      </p>
      <AgentEditor
        locale={locale}
        timeZone={SKETCH_TIME_ZONE}
        agent={agent}
        write
        lastCallText={agent.lastCallAt ? voxDate(agent.lastCallAt, locale, SKETCH_TIME_ZONE) : null}
        lastTestText={agent.lastTestAt ? voxDate(agent.lastTestAt, locale, SKETCH_TIME_ZONE) : null}
        savedUrl="https://agent.example.com/vox"
        voiceChoice={null}
        tips={voxAgentTips(locale, { sampleAgent: VOX_SAMPLE_AGENT_LIVE })}
        docLinks={voxAgentDocLinks(locale)}
        numbersOpen
      />
    </AppShell>
  );
}
