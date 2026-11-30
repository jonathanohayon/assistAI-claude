// The ONE support contact of the vox pages: an e-mail (VP, 01/12). No
// messaging-app link on vox: that sender is shared by every site, so a vox
// link would reach the reception number.
// VOX_SUPPORT_EMAIL stays null until the mailbox exists (a launch gate):
// with null, voxSupportHref answers null and the pages render their
// sentence WITHOUT a link, never a placeholder address.
export const VOX_SUPPORT_EMAIL: string | null = null;

/** A mailto: link with a subject, or null while no address is set. */
export function voxSupportHref(subject: string, email: string | null = VOX_SUPPORT_EMAIL): string | null {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}
