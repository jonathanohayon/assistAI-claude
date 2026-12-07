// VP 04/12: the paused trial's agent number was released at the pause. ONE
// notice for the billing page and "Mes agents"; each page renders it only
// when its server data says numberReleasedAtPause === true.
// VP 07/12: « Le numéro de votre agent a été libéré à la fin de l'essai.
// Écrivez-nous pour poursuivre. ». The second sentence is the LINK text of the
// support WhatsApp link (built by the page's server: lib/support-contact.ts,
// handed down as `waUrl`), shown only when SUPPORT_WHATSAPP is set (no
// « écrivez-nous » without a contact); unset → the first sentence alone.
// The "nouveau numéro… quand vous activerez" wording returns with PLAN_CHECKOUT
// (listed in the activate guard's CHECKOUT-ONLY NOTES, scripts/tests/vox-help.test.ts).
import type { voxT } from "./i18n";

export function NumberReleasedNotice({ t, waUrl }: { t: ReturnType<typeof voxT>; waUrl: string | null }) {
  return (
    <p className="vx-note" data-number-released>
      {t("account.billing.plan.numberReleased")}
      {waUrl ? (
        <>
          {" "}
          <a className="vx-lnk" href={waUrl} target="_blank" rel="noopener noreferrer" data-support-wa>
            {t("account.billing.plan.numberReleasedWrite")}
          </a>
        </>
      ) : null}
    </p>
  );
}
