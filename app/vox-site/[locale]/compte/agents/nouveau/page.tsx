import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../../guard";
import { voxPageMetadata } from "../../../page-metadata";
import { defaultVoxAccountDeps } from "../../account-source";
import { renderWizardPage } from "../../render";

// V6: "/compte/agents/nouveau", the add-agent wizard (a static segment: it
// wins over ../[id]). Behind the vox session (no session → /connexion).
// ?agent=<id> resumes an agent left before its number at step 3. The
// switches are read on the server (../../wizard-source.ts) and reach the page
// as booleans. noindex like every vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("account.wizard.meta.title"), t("account.wizard.meta.description"));
}

export default async function VoxNewAgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const agent = typeof sp.agent === "string" && sp.agent.trim() ? sp.agent.trim() : null;
  return renderWizardPage(locale, await defaultVoxAccountDeps(), agent);
}
