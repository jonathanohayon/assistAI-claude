// The ONE support contact of the vox pages: an e-mail (VP, 01/12). No
// messaging-app link on vox: that sender is shared by every site, so a vox
// link would reach the reception number.
// The address is a SERVER env (VOX_SUPPORT_EMAIL, read only by
// lib/vox-support-email.ts) that each page hands down as a prop. With null
// (unset), voxSupportHref answers null and the pages render their sentence
// WITHOUT a link, never a placeholder address. This file stays pure: it is in
// the client graph (ClaimNotice), so it never reads the env.

/** A mailto: link with a subject, or null while no address is set. */
export function voxSupportHref(subject: string, email: string | null): string | null {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}`;
}
