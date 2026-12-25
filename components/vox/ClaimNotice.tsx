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
import { SignInAgain } from "./SignInAgain";
import { voxSupportSentence } from "./SupportSentence";

export function ClaimNotice({
  locale,
  claiming,
  claimError,
  supportEmail,
  supportUrl,
}: {
  locale: VoxLocale;
  claiming: boolean;
  claimError: ClaimRefusal | null;
  /** The vox support address (VOX_SUPPORT_EMAIL, handed by the server); null = none yet. */
  supportEmail: string | null;
  /** The support WhatsApp link (built by the server: lib/support-contact.ts); null = none. */
  supportUrl: string | null;
}) {
  const t = useTranslations("Vox");
  const claimLine = claiming ? t("account.wizard.number.taking") : claimError ? t(`account.wizard.number.claim.${claimError}`) : "";
  return (
    <>
      <p className={claimNoticeClass(claimError)} role="status" data-claim-error={claimError ?? ""}>
        {claimLine}
        {claiming ? null : <SignInAgain locale={locale} refused={claimError} />}
      </p>
      {claimError === "number_wrong_site" ? (
        // VP 05/12: « Écrivez-nous … » only WITH a contact; else the refusal sentence alone.
        <WrongSiteWrite t={t} email={supportEmail} waUrl={supportUrl} />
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

/**
 * The claim line's look (VP 14/12): a PLAN LIMIT (claimSeesPlan: no number on
 * this plan / trial, no active plan) is a plan fact, said in ink, whether the
 * server refused up front or the claim answered 409; every other refusal (a
 * failed purchase, a taken number, …) keeps the error style.
 */
export function claimNoticeClass(claimError: ClaimRefusal | null): string {
  if (!claimError) return "vx-editor__status";
  return claimSeesPlan(claimError) ? "vx-editor__status vx-editor__status--plan" : "vx-editor__status vx-editor__status--error";
}

function WrongSiteWrite({ t, email, waUrl }: { t: ReturnType<typeof useTranslations<"Vox">>; email: string | null; waUrl: string | null }) {
  const sentence = voxSupportSentence(t, "account.wizard.number.wrongSiteWrite", { email, waUrl, subject: t("activate.greeting") });
  return sentence === null ? null : (
    <p className="vx-editor__line" data-support-line>
      {sentence}
    </p>
  );
}
