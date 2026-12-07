import { setRequestLocale } from "next-intl/server";

import { HomePage } from "@/components/marketing/HomePage";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { RECEPTIONIST_HOME } from "@/lib/marketing/home-content";

// Fully static per locale (prerendered at build, see [locale]/layout.tsx).
// No data is read here: the plan prices are fetched on the client from
// GET /api/public/plan-pricing, so an admin price edit needs no rebuild and
// the HTML never carries a price. The one server value read here is the
// support WhatsApp number (SUPPORT_WHATSAPP, lib/support-whatsapp.ts), handed
// down as a prop: on this prerendered page it is read when the page renders
// (at build), so a change of that env takes effect with the next deploy.
//
// Redesign 2026-06: 16 → 12 sections. The merges (Journey = TwoMinutesToLive
// + HowItWorks, FeatureBento = Features + VoiceConfigShowcase, Proof =
// PerformanceShowcase + SocialProof, TrustStrip = compressed Security) remove
// repetition, not arguments. 2026-11-05: OutboundCalling removed from the
// public page (salons and clinics only; outbound stays in the app).
export default async function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // The sections, their order and their content come from the content
  // object (lib/marketing/home-content.ts).
  return <HomePage content={RECEPTIONIST_HOME} supportUrl={supportWhatsappUrl("reception", locale)} supportRuntime={{ site: "reception", locale }} />;
}
