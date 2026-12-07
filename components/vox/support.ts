// The vox support contacts, both optional and both handed down by the page's
// server as props (never read here: this file is in the client graph,
// ClaimNotice):
//   - WhatsApp (VP 07/12): the SAME support number as the other sites; the
//     link (with the greeting naming Vox Tamara) is built on the server by
//     lib/support-contact.ts, the one builder of every contact link;
//   - e-mail: the VOX_SUPPORT_EMAIL env read by lib/vox-support-email.ts.
// With null (unset), the pages render their sentence WITHOUT that link,
// never a placeholder.

/** Both vox support contacts; each null while its env is unset. */
export type VoxSupportContacts = { email: string | null; waUrl: string | null };

/** A mailto: link with a subject, or null while no address is set. */
export function voxSupportHref(subject: string, email: string | null): string | null {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}
