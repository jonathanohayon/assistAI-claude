// PhoneScene (J1, F4 .ph): the hero's photo of a phone held in hand, with
// the agents' contact list as LIVE HTML laid on its blank screen. The screen
// box takes the mockup's exact percentages of the frame (vox.css .vx-phone)
// and is a size container: its type is in cqw, so it scales with the photo
// (never under the 12 px floor). The frame is dir="ltr" (the photo's
// geometry is physical); the list inside follows the page's direction.
// Mock numbers only. "Réunir mes agents" is a disabled action that says
// "bientôt" (the meeting is being built). Hooks for J2: data-vx-scene,
// data-vx-contact, data-vx-state, data-vx-bars.
import { FigureCaption } from "./FigureCaption";
import { voxT } from "./i18n";
import { voxDir, type VoxLocale } from "./locales";
import { MOCK_NUMBERS } from "./mock";
import { Photo } from "./Photo";
import { VoiceBars } from "./VoiceBars";

export const PHONE_CONTACTS = ["sales", "support", "finance"] as const;

export function PhoneScene({ locale, fig }: { locale: VoxLocale; fig: number }) {
  const t = voxT(locale);
  return (
    <figure className="vx-phone" data-vx-scene="phone">
      <div className="vx-phone__f" dir="ltr">
        <Photo name="phone" alt={t("photos.phone")} sizes="(min-width: 56.25rem) 32rem, (min-width: 30rem) 28rem, 100vw" priority />
        <div className="vx-phone__scr">
          <div className="vx-phone__in" dir={voxDir(locale)}>
            <p className="vx-phone__t">{t("phone.title")}</p>
            <p className="vx-phone__s">{t("phone.subtitle")}</p>
            <ul className="vx-phone__list" aria-label={t("phone.listLabel")}>
              {PHONE_CONTACTS.map((c, i) => {
                const live = i === 0;
                return (
                  <li key={c} className="vx-phone__c" data-vx-contact={c} data-vx-state={live ? "live" : "idle"}>
                    <span className="vx-phone__nm">
                      <i className="vx-phone__sq" aria-hidden="true" />
                      {t(`phone.agents.${c}`)}
                    </span>
                    <span className="vx-phone__nb" dir="ltr">
                      {MOCK_NUMBERS[i]}
                    </span>
                    <span className="vx-phone__st">
                      {live ? t("phone.live") : t("phone.call")}
                      {live ? <VoiceBars n={6} className="vx-phone__bars" /> : null}
                    </span>
                    <i className="vx-phone__cb" aria-hidden="true" />
                  </li>
                );
              })}
            </ul>
            <button type="button" className="vx-phone__b" disabled data-vx-seam="gather">
              {t("phone.gather")} <span className="vx-phone__soon">{t("phone.soon")}</span>
            </button>
            <p className="vx-phone__n">{t("phone.gatherNote")}</p>
          </div>
        </div>
      </div>
      <FigureCaption label={t("labels.fig", { n: fig })}>{t("phone.caption")}</FigureCaption>
    </figure>
  );
}
