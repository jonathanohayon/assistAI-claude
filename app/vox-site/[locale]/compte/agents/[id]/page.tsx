import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../../guard";
import { voxPageMetadata } from "../../../page-metadata";
import { defaultVoxAccountDeps, voxAgentTabName } from "../../account-source";
import { renderAgentPage } from "../../render";

// V5: "/compte/agents/[id]", one agent's settings (C2 .panel, C3 look).
// Behind the vox session; an id that is not one of the account's agents →
// 404 (so /compte/agents/nouveau, the V6 wizard's path, 404s until V6).
// The tab says the agent's name first (25/12): two agents' tabs are told apart.
export async function generateMetadata({ params }: { params: Promise<{ locale: string; id: string }> }): Promise<Metadata> {
  const { locale: l, id } = await params;
  const locale = await requireVox(l);
  const t = voxT(locale);
  const name = await voxAgentTabName(id, await defaultVoxAccountDeps());
  return voxPageMetadata(t("account.meta.agentTitle", { name: name ?? t("account.agent.settings") }), t("account.meta.agentDescription"));
}

export default async function VoxAgentPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return renderAgentPage(locale, id, await defaultVoxAccountDeps());
}
