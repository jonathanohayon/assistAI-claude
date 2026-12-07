// The vox support contacts, both optional and both handed down by the page's
// server as props (never read here: this file is in the client graph,
// ClaimNotice):
//   - WhatsApp (VP 07/12): the SAME support number as the other sites, the
//     SUPPORT_WHATSAPP env read by lib/support-whatsapp.ts; the greeting names
//     Vox Tamara;
//   - e-mail: the VOX_SUPPORT_EMAIL env read by lib/vox-support-email.ts.
// With null (unset), each builder answers null and the pages render their
// sentence WITHOUT that link, never a placeholder.
import { supportHref } from "@/lib/support-href";

/** Both vox support contacts; each null while its env is unset. */
export type VoxSupportContacts = { email: string | null; phone: string | null };

/** A mailto: link with a subject, or null while no address is set. */
export function voxSupportHref(subject: string, email: string | null): string | null {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}

/** The WhatsApp link with the vox greeting typed in, or null while no number is set. */
export function voxWhatsappHref(greeting: string, phone: string | null): string | null {
  return supportHref(greeting, phone);
}
