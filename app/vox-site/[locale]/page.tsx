import type { Metadata } from "next";

import { signUpPath } from "@/lib/auth/sign-in-path";
import { tryDemo } from "@/lib/demo-agent/public";
import { publishedDemo } from "@/lib/demo-agent/published";
import { voxTestCardTitle } from "@/components/vox/test-card-title";
import { voxMicTestEnabled } from "@/lib/live-test/voice-test";
import { voiceTryEnabled } from "@/lib/voice-try/handler";
import { VOICE_TRY_LOCALES } from "@/lib/voice-try/policy";

import { AgentTester } from "@/components/vox/AgentTester";
import { voxClientMessages } from "@/components/vox/client-messages";
import { DemoCall } from "@/components/vox/DemoCall";
import { voxT } from "@/components/vox/i18n";
import { ListenPlayer } from "@/components/vox/ListenPlayer";
import { voxEngineList } from "@/components/vox/engines";
import { FeatureGrid } from "@/components/vox/FeatureGrid";
import { VOX_SAMPLE_AGENT_LIVE } from "@/components/vox/sample-agent";
import { ContractShortSection, EndBand, HowStepsSection, PricingShortSection, TechSection } from "@/components/vox/sections";
import { VoxMotion } from "@/components/vox/motion/VoxMotion";
import { Hero } from "@/components/vox/skin";
import { VoxIntlProvider } from "@/components/vox/VoxIntlProvider";

import { requireVox } from "./guard";
import { voxHeroFlags } from "./hero-flags";
import { extraAgentOrderable, loadVoxPricing } from "./pricing-source";
import { withVoxAlternates } from "./indexed-metadata";
import { voxPublicPageMetadata } from "./page-metadata";

// The vox landing, direction C (Jonathan 13/12, board « Accueil C »): the
// hero (the promise + the hands-free photo with its sample call), the try band
// right under it (22/12), the feature grid (a number per agent, the POST / JSON pair, the microphone, the meeting
// « Bientôt », three languages); the three steps (VP 14/12: the only place
// the home explains how it works; the header's « Fonctionnement » lands on
// its anchor, home-nav.ts), in direction C; then the developer material
// LOWER, "Pour les développeurs" (J1's meeting section left the landing:
// the grid's meeting card carries it now). ORDER (VP 14/12, pinned by
// HOME_SECTION_ORDER): hero (+ try band) → feature grid → three steps → signal path →
// contract → pricing teaser:
// V2's sections, each in its SHORT version with a link (the full contract
// and time limits live on /fonctionnement, the full pricing on /tarifs: no
// section body on two pages). Static, server-rendered, complete without JS.
// LAUNCH GATE 5: no latency figure, no benchmark. Prices come from the
// catalogue in force (pricing-source.ts).
// Metadata is guarded too: Next resolves a page's metadata even when the
// layout answers 404, so a static `metadata` would leak the title into the
// 404 payload of a direct /vox-site request.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const locale = await requireVox((await params).locale);
  const t = voxT(locale);
  return withVoxAlternates(voxPublicPageMetadata("home", t("meta.title"), t("meta.description")), "home", locale);
}

export default async function VoxHome({ params }: { params: Promise<{ locale: string }> }) {
  // The layout guards already; the page guards too so it never renders alone.
  const locale = await requireVox((await params).locale);
  // J3: the three flagged hero blocks, each read on the SERVER (hero-flags.ts)
  // and passed through Hero's `extras`; a flag off = the extra is absent =
  // nothing rendered (the Hero renders no wrapper for an absent extra).
  const flags = voxHeroFlags();
  // The published demo's name and questions (memory, 30 s; never throws): read only when the card is shown.
  const [pricing, published] = await Promise.all([loadVoxPricing(), VOX_SAMPLE_AGENT_LIVE && flags.tester ? publishedDemo.get() : null]);
  const t = voxT(locale);
  // C7 (VP 14/12): every mic-test promise on the home follows the mic route's own reader.
  const micTest = voxMicTestEnabled();
  // #669 (VP 14/12): the try card's voice row only when EVERY switch is on, read here on the server:
  // PUBLIC_AGENT_TEST (flags.tester: the card itself), the sample (VOX_SAMPLE_AGENT_LIVE) and VOICE_TRY
  // (the route's one reader); a page language the route accepts (fr / en). Off = the card as before.
  const voiceTry = flags.tester && VOX_SAMPLE_AGENT_LIVE && voiceTryEnabled() && (VOICE_TRY_LOCALES as readonly string[]).includes(locale);
  // The try card's sample option: the code constant (Task C), never an env switch.
  // The way to the real voice: the sign-up page + the mic button's REAL label (the account's messages).
  const tester = (
    <AgentTester
      locale={locale}
      sampleAgent={VOX_SAMPLE_AGENT_LIVE}
      demo={tryDemo(published, locale)}
      voiceWay={micTest ? { signupHref: signUpPath("vox", locale), micLabel: voxTestCardTitle(locale) } : undefined}
      voiceTry={voiceTry ? { signupHref: signUpPath("vox", locale) } : undefined}
    />
  );
  const extras = {
    // #692: the layout ships the public scope WITHOUT the voice row's copy (Vox.tryAgent.voice: gated,
    // client-messages.ts). With `voiceTry` on, the card alone gets the public scope with it (the same one
    // value, never read again); off, no provider is added and the copy never reaches the page.
    tryField: flags.tester ? (
      voiceTry ? (
        <VoxIntlProvider locale={locale} messages={voxClientMessages(locale, "public", { voiceTry })}>
          {tester}
        </VoxIntlProvider>
      ) : (
        tester
      )
    ) : undefined,
    // The hero's second pill follows the same one value: « Parler » with the voice, « Essayer » without.
    tryVoice: voiceTry,
    listen: flags.listen ? <ListenPlayer src={flags.listen} /> : undefined,
    demo: flags.demo ? <DemoCall locale={locale} e164={flags.demo} /> : undefined,
  };
  return (
    <>
      <Hero locale={locale} pricing={pricing} extras={extras} />
      <FeatureGrid locale={locale} n={1} micTest={micTest} />
      <HowStepsSection locale={locale} n={2} />
      <TechSection locale={locale} n={3} fig={1} label={t("promise.developers")} engines={voxEngineList(locale)} />
      <ContractShortSection locale={locale} n={4} flush={false} />
      <PricingShortSection locale={locale} n={5} pricing={pricing} extraOrderable={extraAgentOrderable()} />
      <EndBand locale={locale} />
      {/* J2: the motion layer (renders nothing on the server; reduced motion = this static page). */}
      <VoxMotion />
    </>
  );
}
