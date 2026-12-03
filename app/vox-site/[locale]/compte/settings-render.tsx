// V8: "/compte/parametres" over injected dependencies (the page file passes
// the real ones; the tests pass mocks). SERVER ONLY.
import { AccountNav } from "@/components/vox/AccountNav";
import { AccountSettings } from "@/components/vox/AccountSettings";
import { voxT } from "@/components/vox/i18n";
import { PageHead } from "@/components/vox/Section";

import { requireVox } from "../guard";
import { loadVoxSettings, type VoxSettingsDeps } from "./settings-source";

export async function renderSettingsPage(locale: string, deps: VoxSettingsDeps) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const profile = await loadVoxSettings(l, deps);
  return (
    <>
      <PageHead label={t("account.rail")} title={t("account.settings.h1")} lede={t("account.settings.lede")} />
      <AccountNav locale={l} current="settings" />
      <div className="vx-wrap vx-account__wrap">
        <AccountSettings locale={l} profile={profile} />
      </div>
    </>
  );
}
