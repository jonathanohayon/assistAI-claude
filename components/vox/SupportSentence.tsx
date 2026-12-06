// VP 05/12: no « écrivez-nous » without an address. The ONE way a vox
// sentence that asks the customer to write to us is rendered: the address in
// the sentence, as a mailto (components/vox/support.ts), or NOTHING while
// VOX_SUPPORT_EMAIL is unset (the page then says only what is true today).
// The address always arrives as an argument (the page's server reads the env,
// lib/vox-support-email.ts): this file is in the client graph (ClaimNotice).
// The ActivationLine follows the same rule with its own keys.
import type { ReactNode } from "react";

import type { voxT } from "./i18n";
import { voxSupportHref } from "./support";

type T = ReturnType<typeof voxT>;
/** What voxSupportSentence needs: voxT (server) or useTranslations("Vox") (client). */
type RichT = { rich: (key: VoxWriteToUsKey, values: { email: string; mail: (c: ReactNode) => ReactNode }) => ReactNode };

/** The keys that say « écrivez-nous à {email} »: each carries <mail>{email}</mail>. */
export const VOX_WRITE_TO_US_KEYS = ["help.test.genericRepeat", "start.ask.us", "account.wizard.number.wrongSiteWrite"] as const;
export type VoxWriteToUsKey = (typeof VOX_WRITE_TO_US_KEYS)[number];

/**
 * /aide/demarrer's « Une question » column for the account and the service:
 * « …écrivez-nous à <address>. » with its mailto, or ABSENT while no address
 * is set (the column beside it, the developer help, stays).
 */
export function StartAskUs({ t, email }: { t: T; email: string | null }) {
  const sentence = voxSupportSentence(t, "start.ask.us", t("start.ask.subject"), email);
  if (sentence === null) return null;
  return (
    <div className="vx-intro" data-ask-us>
      <p className="vx:m-0">{sentence}</p>
    </div>
  );
}

/** The sentence with its mailto, or null while no support address is set. */
export function voxSupportSentence(t: RichT, key: VoxWriteToUsKey, subject: string, email: string | null): ReactNode | null {
  const href = voxSupportHref(subject, email);
  if (!href || !email) return null;
  return t.rich(key, {
    email,
    mail: (c) => (
      <a className="vx-lnk" href={href} data-support>
        {c}
      </a>
    ),
  });
}
