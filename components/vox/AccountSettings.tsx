// V8: "/compte/parametres", the account's own settings (VP's list):
//   Profil      the e-mail (read-only: no e-mail-change flow exists on the
//               server), the name only when the account has one, and how the
//               account signs in;
//   Mot de passe  the change form (current password required) for an account
//               that has a password; a Google-only account gets one sentence
//               and NO form;
//   Langue      the site's fr / en: the locale lives in the URL (next-intl
//               keeps the visitor's last one), so the two choices are the
//               same page in each locale, the current one aria-current;
//   Fuseau horaire  (F4) the zone every date and time is shown in, « (par
//               défaut) » when the account has none of its own; changed with a
//               searchable list (TimeZonePicker, PATCH /api/account/time-zone);
//   Supprimer le compte  the red « Supprimer le compte » action and its
//               inline confirm (DeleteAccountSection, a client island), over
//               the existing POST /api/dashboard/delete-account.
// No "sign out everywhere": the server has no mechanism for it beyond a
// password change (which already ends the other sessions, and the page says
// so). Server component; the password form, the time-zone picker and the
// deletion are its client islands.
import { voxT } from "./i18n";
import { VOX_LOCALES, type VoxLocale } from "./locales";
import { Panel, PanelRow } from "./Panel";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { PasswordChangeForm } from "./PasswordChangeForm";
import { voxHref } from "./routes";
import { TimeZonePicker } from "./TimeZonePicker";

const LANGUAGE_NAMES: Record<VoxLocale, string> = { fr: "Français", en: "English" };

export function AccountSettings({
  locale,
  accountId,
  profile,
  timeZone,
  paidUntilDay,
}: {
  locale: VoxLocale;
  /** The account the page was read for, named by each of its writes (lib/connectors/expected-account.ts). */
  accountId: string;
  /** isAdmin (VP 06/12): the delete route refuses admins (403), so no delete block is shown to them. */
  profile: { email: string; displayName: string; hasPassword: boolean; isAdmin?: boolean };
  /** F4: the account's zone as the server resolved it (stored null = the site default applies). */
  timeZone: { stored: string | null; effective: string; siteDefault: string };
  /** The last day of the paid subscription while it is still ahead: the deletion's confirm says it. */
  paidUntilDay?: string | null;
}) {
  const t = voxT(locale);
  const name = profile.displayName.trim();
  return (
    <div className="vx-acct-settings">
      <Panel title={t("account.settings.profile.title")}>
        {name ? <PanelRow label={t("account.settings.profile.name")}>{name}</PanelRow> : null}
        <PanelRow label={t("account.settings.profile.email")} hint={t("account.settings.profile.emailHint")}>
          <span className="vx-acct-settings__value" dir="ltr" data-email>
            {profile.email}
          </span>
        </PanelRow>
        <PanelRow label={t("account.settings.profile.method")}>
          {profile.hasPassword ? t("account.settings.profile.methodPassword") : t("account.settings.profile.methodGoogle")}
        </PanelRow>
      </Panel>

      <Panel title={t("account.settings.password.title")}>
        {/* A Google-only account has no password to change: the row is just « Mot de passe » (VP, #529). */}
        <PanelRow label={t(profile.hasPassword ? "account.settings.password.row" : "account.settings.password.rowNone")}>
          {profile.hasPassword ? (
            <div className="vx-acct-settings__stack">
              <p className="vx-note" data-other-sessions>
                {t("account.settings.password.otherSessions")}
              </p>
              <PasswordChangeForm locale={locale} accountId={accountId} />
            </div>
          ) : (
            <p className="vx-note" data-google-only>
              {t("account.settings.password.googleOnly")}
            </p>
          )}
        </PanelRow>
      </Panel>

      <Panel title={t("account.settings.language.title")}>
        <PanelRow label={t("account.settings.language.row")}>
          <ul className="vx-acct-settings__langs" aria-label={t("account.settings.language.row")}>
            {VOX_LOCALES.map((l) => (
              <li key={l}>
                <a className="vx-lnk" href={voxHref(l, "settings")} lang={l} hrefLang={l} aria-current={l === locale ? "true" : undefined}>
                  {LANGUAGE_NAMES[l]}
                </a>
              </li>
            ))}
          </ul>
        </PanelRow>
      </Panel>

      <Panel title={t("account.settings.timeZone.title")}>
        <PanelRow label={t("account.settings.timeZone.row")} hint={t("account.settings.timeZone.hint")}>
          <TimeZonePicker locale={locale} accountId={accountId} stored={timeZone.stored} effective={timeZone.effective} siteDefault={timeZone.siteDefault} />
        </PanelRow>
      </Panel>

      {profile.isAdmin === true ? null : (
        <Panel title={t("account.settings.delete.title")}>
          <PanelRow label={t("account.settings.delete.row")}>
            <DeleteAccountSection locale={locale} accountId={accountId} paidUntilDay={paidUntilDay} />
          </PanelRow>
        </Panel>
      )}
    </div>
  );
}
