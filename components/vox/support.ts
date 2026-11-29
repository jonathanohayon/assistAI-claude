// The support conversation link of the vox pages: WhatsApp with a greeting
// typed in. SAME logic as today's supportHref (components/marketing/SupportFab.tsx),
// which the vox import guard forbids importing; a test pins the two equal.
// The greeting is vox's own copy (it names Vox Tamara only).
export function voxSupportHref(greeting: string): string {
  const rawPhone = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "972585001007";
  const phone = rawPhone.replace(/[^\d]/g, "");
  return `https://wa.me/${phone}?text=${encodeURIComponent(greeting)}`;
}
