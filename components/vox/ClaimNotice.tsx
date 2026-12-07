"use client";

// The wizard's step-3 claim line (AgentWizard): the claim's state or its
// refusal as one sentence from the copy (never a raw code), then the way
// out a refusal calls for: « Écrivez-nous sur WhatsApp / à <address> » after number_wrong_site (only with a contact),
// the account's offer after a number-entitlement refusal.
import { useTranslations } from "next-intl";

import { claimSeesPlan } from "@/lib/connectors/client/claim-see-plan";
import type { ClaimRefusal } from "@/lib/connectors/client/wizard-requests";

import { TextLink } from "./Button";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";
import { voxSupportSentence } from "./SupportSentence";

export function ClaimNotice({
  locale,
  claiming,
  claimError,
  supportEmail,
  supportPhone,
}: {
  locale: VoxLocale;
  claiming: boolean;
  claimError: ClaimRefusal | null;
  /** The vox support address (VOX_SUPPORT_EMAIL, handed by the server); null = none yet. */
  supportEmail: string | null;
  /** The support WhatsApp number (SUPPORT_WHATSAPP, handed by the server); null = none. */
  supportPhone: string | null;
}) {
  const t = useTranslations("Vox");
  const claimLine = claiming ? t("account.wizard.number.taking") : claimError ? t(`account.wizard.number.claim.${claimError}`) : "";
  return (
    <>
      <p className={claimError ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"} role="status" data-claim-error={claimError ?? ""}>
        {claimLine}
      </p>
      {claimError === "number_wrong_site" ? (
        // VP 05/12: « Écrivez-nous … » only WITH a contact; else the refusal sentence alone.
        <WrongSiteWrite t={t} email={supportEmail} phone={supportPhone} />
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

function WrongSiteWrite({ t, email, phone }: { t: ReturnType<typeof useTranslations<"Vox">>; email: string | null; phone: string | null }) {
  const sentence = voxSupportSentence(t, "account.wizard.number.wrongSiteWrite", { email, phone, subject: t("activate.greeting"), waGreeting: t("activate.waGreeting") });
  return sentence === null ? null : (
    <p className="vx-editor__line" data-support-line>
      {sentence}
    </p>
  );
}
