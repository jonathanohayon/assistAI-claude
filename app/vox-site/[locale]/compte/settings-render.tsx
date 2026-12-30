// V8: "/compte/parametres" over injected dependencies (the page file passes
// the real ones; the tests pass mocks). SERVER ONLY.
import { AccountNav } from "@/components/vox/AccountNav";
import { AccountSettings } from "@/components/vox/AccountSettings";
import { voxDay } from "@/components/vox/billing";
import { voxT } from "@/components/vox/i18n";
import { voxAccountHeadLabel } from "@/components/vox/app-shell-switch";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { PageHead } from "@/components/vox/Section";
import { canonicalTimeZone } from "@/lib/account-timezone";
import { displayTimeZone, SITE_DEFAULT_TIME_ZONE } from "@/lib/display-timezone";

import { requireVox } from "../guard";
import { loadVoxSettings, type VoxSettingsDeps } from "./settings-source";

/** `shell`: the app shell switch (default: the code switch; the route passes nothing). */
export async function renderSettingsPage(locale: string, deps: VoxSettingsDeps, shell: boolean = VOX_APP_SHELL_SERVED) {
  const l = await requireVox(locale);
  const t = voxT(l);
  const { accountId, profile } = await loadVoxSettings(l, deps);
  // F4: the stored zone only when it is a valid one (an unreadable value reads
  // « par défaut », as every page then uses the default), the effective one
  // (lib/display-timezone.ts), and the site default for « Par défaut du site ».
  const stored = canonicalTimeZone(profile.timeZone ?? null);
  const timeZone = {
    stored,
    effective: displayTimeZone({ timeZone: stored, site: "vox" }),
    siteDefault: SITE_DEFAULT_TIME_ZONE.vox,
  };
  const paidUntilDay = profile.paidUntil ? voxDay(profile.paidUntil, l, timeZone.effective) : null;
  return (
    <>
      <PageHead label={voxAccountHeadLabel(t, shell)} title={t("account.settings.h1")} lede={t("account.settings.lede")} />
      <AccountNav locale={l} current="settings" shell={shell} />
      <div className="vx-wrap vx-account__wrap">
        <AccountSettings locale={l} accountId={accountId} profile={profile} timeZone={timeZone} paidUntilDay={paidUntilDay} />
      </div>
    </>
  );
}
