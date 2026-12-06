// The activation line, shared by the public pricing section and the account's
// billing page. Its own file so each side imports only what it renders: a
// component file is the unit of the vox class spaces (vox-class-spaces.test.ts),
// and the account importing sections.tsx would make every public section kit.
import type { voxT } from "./i18n";
import { voxSupportHref } from "./support";

type T = ReturnType<typeof voxT>;

/**
 * The activation line while online payment is closed (pricing page and
 * billing page): « Le paiement en ligne ouvre bientôt. », plus « Une question ?
 * Écrivez-nous. » with a mailto ONLY when a support address is set
 * (the VOX_SUPPORT_EMAIL env, read by the page's server: lib/vox-support-email.ts;
 * null while unset → the sentence alone).
 * Vox's own keys: reception's DashboardBilling.checkoutClosed is not reused.
 */
export function ActivationLine({ t, email, className }: { t: T; email: string | null; className?: string }) {
  const href = voxSupportHref(t("activate.greeting"), email);
  return (
    <div className={className ? `vx-activate ${className}` : "vx-activate"} data-activate>
      <p className="vx-note">
        {t("activate.text")}
        {href ? (
          <>
            {" "}
            {t("activate.ask")}{" "}
            <a className="vx-lnk" href={href} data-support>
              {t("activate.write")}
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
