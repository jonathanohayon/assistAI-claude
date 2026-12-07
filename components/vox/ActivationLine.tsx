// The activation line, shared by the public pricing section and the account's
// billing page. Its own file so each side imports only what it renders: a
// component file is the unit of the vox class spaces (vox-class-spaces.test.ts),
// and the account importing sections.tsx would make every public section kit.
import type { voxT } from "./i18n";
import { voxSupportHref, voxWhatsappHref } from "./support";

type T = ReturnType<typeof voxT>;

/**
 * The activation line while online payment is closed (pricing page and
 * billing page): « Le paiement en ligne ouvre bientôt. », plus « Une question ? »
 * and the contact link(s) ONLY when a contact is set (handed down by the
 * page's server: lib/support-whatsapp.ts, lib/vox-support-email.ts):
 *   - e-mail only: « Écrivez-nous. » (the mailto);
 *   - WhatsApp only: « Nous écrire sur WhatsApp »;
 *   - both: « Nous écrire sur WhatsApp · Nous écrire par e-mail »;
 *   - neither: the sentence alone.
 * Vox's own keys: reception's DashboardBilling.checkoutClosed is not reused.
 */
export function ActivationLine({ t, email, phone, className }: { t: T; email: string | null; phone: string | null; className?: string }) {
  const mailHref = voxSupportHref(t("activate.greeting"), email);
  const waHref = voxWhatsappHref(t("activate.waGreeting"), phone);
  const waLink = waHref ? (
    <a className="vx-lnk" href={waHref} target="_blank" rel="noopener noreferrer" data-support-wa>
      {t("activate.whatsapp")}
    </a>
  ) : null;
  return (
    <div className={className ? `vx-activate ${className}` : "vx-activate"} data-activate>
      <p className="vx-note">
        {t("activate.text")}
        {mailHref || waHref ? (
          <>
            {" "}
            {t("activate.ask")}{" "}
            {waLink}
            {waLink && mailHref ? " · " : null}
            {mailHref ? (
              <a className="vx-lnk" href={mailHref} data-support>
                {waLink ? t("activate.email") : t("activate.write")}
              </a>
            ) : null}
          </>
        ) : null}
      </p>
    </div>
  );
}
