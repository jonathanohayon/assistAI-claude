// #725 SKETCH ONLY (throwaway branch sketch/vox-left-rail, never merged):
// « Mes agents » inside the left-rail shell, over the MOCK account (no DB,
// no session). The real /compte pages are untouched.
//   ?doc=a|b       Documentation as a sixth destination (a) or at the rail's bottom (b, default)
//   ?rail=icons    the rail starts collapsed (capture); otherwise the remembered state
import { AgentList } from "@/components/vox/AgentList";
import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../guard";
import { AppShell } from "./AppShell";
import { docPlacementOf, railStartOf, SKETCH_TIME_ZONE, SKETCH_VIEW } from "./mock";
import { sketchShellProps } from "./shell-props";

export default async function SketchAgentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const locale = await requireVox((await params).locale);
  const q = await searchParams;
  const t = voxT(locale);
  const shell = sketchShellProps(locale, { current: "agents", doc: docPlacementOf(q.doc), railStart: railStartOf(q.rail) });
  return (
    <AppShell {...shell}>
      <header className="vx-app__title">
        <h1>{t("account.agents.h1")}</h1>
        <p>{t("account.agents.lede")}</p>
      </header>
      <AgentList view={SKETCH_VIEW} locale={locale} timeZone={SKETCH_TIME_ZONE} />
    </AppShell>
  );
}
