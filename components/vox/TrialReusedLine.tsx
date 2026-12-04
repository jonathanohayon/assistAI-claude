// The returning e-mail's line (#562): « Votre essai a déjà été utilisé avec
// cette adresse. » and, where a link fits (never on the billing page itself),
// « Voir votre offre » to /{locale}/compte/facturation. A server component.
import { TextLink } from "./Button";
import type { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

type T = ReturnType<typeof voxT>;

export function TrialReusedLine({ t, locale, link = true }: { t: T; locale: VoxLocale; link?: boolean }) {
  return (
    <p className="vx-note vx-account__add" data-trial-reused>
      {t("account.trialReused.line")}
      {link ? (
        <>
          {" "}
          <TextLink href={voxHref(locale, "billing")}>{t("account.trialReused.seePlan")}</TextLink>
        </>
      ) : null}
    </p>
  );
}
