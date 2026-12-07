// VP 04/12: the paused trial's agent number was released at the pause. ONE
// notice for the billing page and "Mes agents"; each page renders it only
// when its server data says numberReleasedAtPause === true.
// VP 07/12: « Le numéro de votre agent a été libéré à la fin de l'essai.
// Écrivez-nous pour poursuivre. ». The second sentence is the LINK text of the
// support mailto, shown only when VOX_SUPPORT_EMAIL is set (VP 05/12: no
// « écrivez-nous » without an address); unset → the first sentence alone.
// The "nouveau numéro… quand vous activerez" wording returns with PLAN_CHECKOUT
// (listed in the activate guard's CHECKOUT-ONLY NOTES, scripts/tests/vox-help.test.ts).
import type { voxT } from "./i18n";
import { voxSupportHref } from "./support";

export function NumberReleasedNotice({ t, email }: { t: ReturnType<typeof voxT>; email: string | null }) {
  const href = voxSupportHref(t("activate.greeting"), email);
  return (
    <p className="vx-note" data-number-released>
      {t("account.billing.plan.numberReleased")}
      {href ? (
        <>
          {" "}
          <a className="vx-lnk" href={href} data-support>
            {t("account.billing.plan.numberReleasedWrite")}
          </a>
        </>
      ) : null}
    </p>
  );
}
