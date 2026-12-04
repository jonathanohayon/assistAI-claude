import type { Metadata } from "next";

import { voxT } from "@/components/vox/i18n";

import { requireVox } from "../../guard";
import { voxPageMetadata } from "../../page-metadata";
import { renderSettingsPage } from "../settings-render";
import { defaultVoxSettingsDeps } from "../settings-source";

// V8: "/compte/parametres", the account's own settings. Behind the vox
// session (no session → /connexion), rendered per request from the server's
// read of the session's account. noindex like every vox page.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return voxPageMetadata(t("account.meta.settingsTitle"), t("account.meta.settingsDescription"));
}

export default async function VoxSettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderSettingsPage((await params).locale, await defaultVoxSettingsDeps());
}
