"use client";

// The wizard's step-3 claim line (AgentWizard): the claim's state or its
// refusal as one sentence from the copy (never a raw code), then the way
// out a refusal calls for: the support address after number_wrong_site,
// the account's offer after a number-entitlement refusal.
import { useTranslations } from "next-intl";

import { claimSeesPlan } from "@/lib/connectors/client/claim-see-plan";
import type { ClaimRefusal } from "@/lib/connectors/client/wizard-requests";

import { TextLink } from "./Button";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

export function ClaimNotice({
  locale,
  claiming,
  claimError,
  supportHref,
}: {
  locale: VoxLocale;
  claiming: boolean;
  claimError: ClaimRefusal | null;
  supportHref: string | null;
}) {
  const t = useTranslations("Vox");
  const claimLine = claiming ? t("account.wizard.number.taking") : claimError ? t(`account.wizard.number.claim.${claimError}`) : "";
  return (
    <>
      <p className={claimError ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-claim-error={claimError ?? ""}>
        {claimLine}
      </p>
      {claimError === "number_wrong_site" && supportHref ? (
        // This account can't take a number here: no retry, only the way to reach us.
        <p className="vx-editor__line" data-support>
          <a className="vx-lnk" href={supportHref}>
            {t("activate.email")}
          </a>
        </p>
      ) : null}
      {claimSeesPlan(claimError) ? (
        // No number on this plan / trial: the agent stays saved, the offer is the way on.
        <p className="vx-editor__line" data-see-plan>
          <TextLink href={voxHref(locale, "billing")}>{t("account.wizard.number.seePlan")}</TextLink>
        </p>
      ) : null}
    </>
  );
}
