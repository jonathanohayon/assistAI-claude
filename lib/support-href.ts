// The support conversation link (WhatsApp, with a greeting typed in). Pure:
// the number always arrives as an argument, read on the server by
// lib/support-whatsapp.ts and passed down as a prop. This module is in the
// client graph (SupportFab, the billing screens), so it never reads the env.

/** The wa.me link with the greeting, or null when no support number is set (the caller then renders no link). */
export function supportHref(greeting: string, phone: string | null): string | null {
  if (!phone) return null;
  return `https://wa.me/${phone}?text=${encodeURIComponent(greeting)}`;
}
