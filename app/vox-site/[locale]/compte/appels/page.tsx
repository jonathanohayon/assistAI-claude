import type { Metadata } from "next";

import { requireVox } from "../../guard";
import { voxPageMetadata } from "../../page-metadata";
import { voxCallsT } from "../_calls/copy";
import { renderCallsPage } from "../_calls/render";
import { defaultVoxCallsDeps } from "../_calls/source";
import { defaultVoxAccountDeps } from "../account-source";

// V7: "/compte/appels", the call log (C2 .logs). Behind the vox session (no
// session → /connexion). Rendered per request: the server reads the calls
// with GET /api/dashboard/calls's reader; ?jours= picks the period,
// ?cursor= is the API's paging. noindex like every vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxCallsT(locale);
  return voxPageMetadata(t("meta.listTitle"), t("meta.listDescription"));
}

export default async function VoxCallsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  return renderCallsPage(locale, sp, await defaultVoxCallsDeps(await defaultVoxAccountDeps()));
}
