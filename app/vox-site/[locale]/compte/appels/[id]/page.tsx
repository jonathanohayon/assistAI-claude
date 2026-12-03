import type { Metadata } from "next";

import { requireVox } from "../../../guard";
import { voxPageMetadata } from "../../../page-metadata";
import { voxCallsT } from "../../_calls/copy";
import { renderCallPage } from "../../_calls/render";
import { defaultVoxCallsDeps } from "../../_calls/source";
import { defaultVoxAccountDeps } from "../../account-source";

// V7: "/compte/appels/[id]", one call: its facts, its response times as
// measured (call level, then turn by turn), its summary and transcript.
// Behind the vox session; a call that is not the account's (or not a uuid)
// → 404, as GET /api/dashboard/calls/[id]. noindex like every vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string; id: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxCallsT(locale);
  return voxPageMetadata(t("meta.callTitle"), t("meta.callDescription"));
}

export default async function VoxCallPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return renderCallPage(locale, id, await defaultVoxCallsDeps(await defaultVoxAccountDeps()));
}
