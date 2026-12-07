// VP 05/12 + 07/12: no « écrivez-nous » without a contact. The ONE way a vox
// sentence that asks the customer to write to us is rendered: with the
// WhatsApp link, the address (a mailto) or both, each from its own key
// variant (components/vox/support.ts), or NOTHING while neither is set (the
// page then says only what is true today).
// The contacts always arrive as arguments (the page's server reads the envs,
// lib/support-whatsapp.ts and lib/vox-support-email.ts): this file is in the
// client graph (ClaimNotice).
// The ActivationLine follows the same rule with its own keys.
import type { ReactNode } from "react";

import type { voxT } from "./i18n";
import { voxSupportHref, voxWhatsappHref, type VoxSupportContacts } from "./support";

type T = ReturnType<typeof voxT>;
type Chunk = (c: ReactNode) => ReactNode;
/** What voxSupportSentence needs: voxT (server) or useTranslations("Vox") (client). */
type RichT = {
  rich: (key: VoxWriteToUsVariant, values: { email?: string; mail?: Chunk; wa?: Chunk }) => ReactNode;
};

/**
 * The keys that say « écrivez-nous »: each comes in three variants, one per
 * contact set: `<key>` (e-mail only: <mail>{email}</mail>), `<key>Wa`
 * (WhatsApp only: <wa>…</wa>) and `<key>Both` (both links).
 */
export const VOX_WRITE_TO_US_KEYS = ["help.test.genericRepeat", "start.ask.us", "account.wizard.number.wrongSiteWrite"] as const;
export type VoxWriteToUsKey = (typeof VOX_WRITE_TO_US_KEYS)[number];
export type VoxWriteToUsVariant = VoxWriteToUsKey | `${VoxWriteToUsKey}Wa` | `${VoxWriteToUsKey}Both`;
/** The variant suffixes, with the links each must carry. */
export const VOX_WRITE_TO_US_VARIANTS = [
  { suffix: "", mail: true, wa: false },
  { suffix: "Wa", mail: false, wa: true },
  { suffix: "Both", mail: true, wa: true },
] as const;

/** What a write-to-us sentence needs besides its key: the contacts and the text each link pre-fills. */
export type VoxSupportArgs = VoxSupportContacts & {
  /** The mailto subject. */
  subject: string;
  /** The WhatsApp greeting (names Vox Tamara). */
  waGreeting: string;
};

/**
 * /aide/demarrer's « Une question » column for the account and the service:
 * « …écrivez-nous sur WhatsApp / à <address>. » with its link(s), or ABSENT
 * while no contact is set (the column beside it, the developer help, stays).
 */
export function StartAskUs({ t, email, phone }: { t: T; email: string | null; phone: string | null }) {
  const sentence = voxSupportSentence(t, "start.ask.us", { email, phone, subject: t("start.ask.subject"), waGreeting: t("activate.waGreeting") });
  if (sentence === null) return null;
  return (
    <div className="vx-intro" data-ask-us>
      <p className="vx:m-0">{sentence}</p>
    </div>
  );
}

/** The sentence with its link(s), or null while neither contact is set. */
export function voxSupportSentence(t: RichT, key: VoxWriteToUsKey, a: VoxSupportArgs): ReactNode | null {
  const mailHref = voxSupportHref(a.subject, a.email);
  const waHref = voxWhatsappHref(a.waGreeting, a.phone);
  if (!mailHref && !waHref) return null;
  const mail: Chunk = (c) => (
    <a className="vx-lnk" href={mailHref ?? undefined} data-support>
      {c}
    </a>
  );
  const wa: Chunk = (c) => (
    <a className="vx-lnk" href={waHref ?? undefined} target="_blank" rel="noopener noreferrer" data-support-wa>
      {c}
    </a>
  );
  if (mailHref && waHref && a.email) return t.rich(`${key}Both`, { email: a.email, mail, wa });
  if (waHref) return t.rich(`${key}Wa`, { wa });
  return t.rich(key, { email: a.email ?? "", mail });
}
