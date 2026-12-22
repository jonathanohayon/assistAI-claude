// « Why the test can't start » when the ACCOUNT is the reason (the trial over, not started yet, the subscription
// expired): a true sentence + what to do about it, with ONE link the site decided on its server (it alone knows
// whether online payment is open). Words: ./test-messages.ts. Hook-free, no colour of its own (the callout's).
//   action "billing"  → « Choisissez une offre… » + the plans link;
//   action "contact"  → « Écrivez-nous… » + the support link (new tab);
//   no action         → the fact alone: never « écrivez-nous » without a way to write, never a dead link.
import { accountRefusalAction, TEST_CARD_MESSAGES, voiceTestErrorMessage, type AccountRefusalReason } from "./test-messages";
import type { VoiceModuleLocale, VoiceTestAccountAction } from "./types";

export function AccountRefusalText({ locale, reason, action }: { locale: VoiceModuleLocale; reason: AccountRefusalReason; action?: VoiceTestAccountAction | null }) {
  const shown = accountRefusalAction(reason, action);
  const links = TEST_CARD_MESSAGES[locale].account.links;
  return (
    <>
      {voiceTestErrorMessage(locale, reason, null, false, shown)}
      {shown ? (
        <>
          {" "}
          <a
            href={shown.href}
            {...(shown.kind === "contact" ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            data-vm-test-account-action={shown.kind}
            className="whitespace-nowrap font-semibold underline underline-offset-2 focus-visible:focus-ring"
          >
            {links[shown.kind]}
          </a>
        </>
      ) : null}
    </>
  );
}
