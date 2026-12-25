// What a customer whose calls are refused can do next (walk-through 25/12): with online payment open, the offer; closed,
// « Écrivez-nous pour poursuivre. » on the support contact; no contact → nothing (never « écrivez-nous » without one).
// The page's server decides which (lib/grace-banner.ts graceAction). Never beside the released-number notice's own link.
import type { GraceAction } from "@/lib/grace-banner";

import { TextLink } from "./Button";
import type { voxT } from "./i18n";

export function PausedNext({ t, action }: { t: ReturnType<typeof voxT>; action: GraceAction }) {
  if (!action) return null;
  if (action.kind === "renew") return <TextLink href={action.href}>{t("account.agents.seePlan")}</TextLink>;
  return (
    <a className="vx-lnk" href={action.href} {...(action.href.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer" })} data-paused-next="contact">
      {t("account.billing.plan.numberReleasedWrite")}
    </a>
  );
}
