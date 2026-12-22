// The « Numéro » row of an agent WITHOUT a number: « Choisir un numéro » (the
// wizard's own number step for this agent), or the true reason it cannot have
// one. The rule is the server's (lib/connectors/number-availability.ts), never
// decided here; it only informs, the claim still decides. A server component:
// the page hands it to AgentEditor.
import type { NumberAvailability, NumberUnavailableReason } from "@/lib/connectors/number-availability-kind";
import type { GraceAction } from "@/lib/grace-banner";

import { Button, TextLink } from "./Button";
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";
import { voxResumeHref } from "./routes";
import { SoonTag } from "./SoonTag";

/** The reasons a plan settles: the way on is the plans, or the support contact while online payment is closed. */
const PLAN_REASONS: readonly NumberUnavailableReason[] = ["trial_number_used", "account_inactive", "not_included"];

export function NumberChoice({ locale, agentId, availability, planAction }: { locale: VoxLocale; agentId: string; availability: NumberAvailability; planAction: GraceAction }) {
  const t = voxT(locale);
  if (availability.ok) {
    return (
      <div className="vx-editor__line" data-number-choice="ok">
        <span className="vx-editor__value">{t("account.agents.noNumber")}</span>
        <Button href={voxResumeHref(locale, agentId)} size="sm" data-choose-number="">
          {t("account.agent.numberChoice.choose")}
        </Button>
      </div>
    );
  }
  const { reason } = availability;
  return (
    <div data-number-choice={reason}>
      <div className="vx-editor__line">
        <span className="vx-editor__value">{t("account.agents.noNumber")}</span>
        {reason === "paid_extra_unavailable" ? <SoonTag locale={locale} /> : null}
      </div>
      <p className="vx-note">
        {t(`account.agent.numberChoice.why.${reason}`)}
        {planAction && PLAN_REASONS.includes(reason) ? (
          <>
            {" "}
            {planAction.kind === "renew" ? (
              <TextLink href={planAction.href}>{t("account.agents.seePlan")}</TextLink>
            ) : (
              <a className="vx-lnk" href={planAction.href} target="_blank" rel="noopener noreferrer">
                {t("account.agent.numberChoice.contact")}
              </a>
            )}
          </>
        ) : null}
      </p>
    </div>
  );
}
