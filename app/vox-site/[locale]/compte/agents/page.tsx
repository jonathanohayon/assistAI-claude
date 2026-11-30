import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../guard";
import { voxPageMetadata } from "../../page-metadata";
import { defaultVoxAccountDeps } from "../account-source";
import { renderAgentsPage } from "../render";

// V5: "/compte/agents", the customer's agents (C2 .app .agents). Behind the
// vox session (no session → /connexion). Rendered per request: the list is
// the server's read (loadConnectorsPage), the write switch is read on the
// server and reaches the page as a boolean. noindex like every vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("account.meta.agentsTitle"), t("account.meta.agentsDescription"));
}

export default async function VoxAgentsPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderAgentsPage((await params).locale, await defaultVoxAccountDeps());
}
