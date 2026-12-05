// VP 04/12: the paused trial's agent number was released at the pause. ONE
// notice for the billing page and "Mes agents"; each page renders it only
// when its server data says numberReleasedAtPause === true.
import type { voxT } from "./i18n";

export function NumberReleasedNotice({ t }: { t: ReturnType<typeof voxT> }) {
  return (
    <p className="vx-note" data-number-released>
      {t("account.billing.plan.numberReleased")}
    </p>
  );
}
