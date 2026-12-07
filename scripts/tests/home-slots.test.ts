// Home page slots (L1): the public home is one HomePage fed by a content object.
// Pins the slot order, the anchor ids the sections carry, the defaults of the
// three props (hero stats, FAQ keys, demo), and that page.tsx renders through
// the content object.
// Run with:  npx tsx scripts/tests/home-slots.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_DEMO,
  DEFAULT_FAQ_KEYS,
  DEFAULT_HERO_STATS,
  HERO_MEDIA_KINDS,
  HOME_SLOT_ORDER,
  RECEPTIONIST_HOME,
} from "../../lib/marketing/home-content";

const root = join(__dirname, "..", "..");
const src = (p: string) => readFileSync(join(root, p), "utf8");
const marketing = (name: string) => src(`components/marketing/${name}.tsx`);

// 1. Slot order. The home's own slots keep the page's section order before
// L1; the landing-only slots (showcase, contract, modules, talk) sit between them and
// are empty on the home.
const HOME_OWN_SLOTS = ["hero", "proofStrip", "demo", "how", "features", "useCases", "proof", "pricing", "trust", "faq", "cta"];
const LANDING_ONLY_SLOTS = ["showcase", "contract", "modules", "talk"];
assert.deepEqual(
  [...HOME_SLOT_ORDER],
  ["hero", "proofStrip", "showcase", "demo", "how", "contract", "features", "modules", "useCases", "proof", "pricing", "talk", "trust", "faq", "cta"],
);
assert.deepEqual(
  HOME_SLOT_ORDER.filter((id) => !LANDING_ONLY_SLOTS.includes(id)),
  HOME_OWN_SLOTS,
);

// The receptionist home fills exactly its own slots, with the component it
// had before, and nothing of a landing page (no nav override, no showcase).
assert.deepEqual(Object.keys(RECEPTIONIST_HOME).sort(), [...HOME_OWN_SLOTS].sort());
for (const id of [...LANDING_ONLY_SLOTS, "nav", "footerTagline"]) assert.equal(id in RECEPTIONIST_HOME, false, `home has no ${id}`);
assert.equal("copy" in RECEPTIONIST_HOME.hero, false);
// Hero media: the home keeps its video; the other kinds are landing doors.
assert.equal(RECEPTIONIST_HOME.hero.media, "video");
assert.deepEqual([...HERO_MEDIA_KINDS], ["video", "panel", "diagram"]);
assert.equal("copy" in RECEPTIONIST_HOME.cta, false);
assert.equal(RECEPTIONIST_HOME.proofStrip?.baked, "IntegrationsStrip");
assert.equal(RECEPTIONIST_HOME.how?.baked, "Journey");
assert.equal(RECEPTIONIST_HOME.features?.baked, "FeatureBento");
assert.equal(RECEPTIONIST_HOME.useCases?.baked, "Industries");
assert.equal(RECEPTIONIST_HOME.proof?.baked, "Proof");
assert.equal(RECEPTIONIST_HOME.trust?.baked, "TrustStrip");
// No outbound section on the public page.
assert.equal("outbound" in RECEPTIONIST_HOME, false);

// HomePage renders Nav, the slots in HOME_SLOT_ORDER, Footer, SupportFab,
// inside the same wrapper as before. Nav and Footer get the home's defaults
// when the content has no `nav` (the home).
const homePage = src("components/marketing/HomePage.tsx");
assert.match(homePage, /<RespectReducedMotion>\s*<main className="noise-grain relative flex flex-col overflow-x-hidden">\s*<Nav nav=\{content\.nav\} overLight=\{heroIsLight\(content\)\} \/>\s*\{HOME_SLOT_ORDER\.map\(/);
// The nav keeps white links over the home's video: only a light landing door
// turns them dark from the top.
assert.match(homePage, /return !!hero && hero\.media !== "video" && DOOR_TONE\[hero\.media\] === "light";/);
assert.match(marketing("Nav"), /overLight = false,/);
assert.match(marketing("Nav"), /const darkText = scrolled \|\| overLight;/);
assert.match(homePage, /\)\}\s*<Footer anchorBase=\{content\.nav \? "\/" : ""\} tagline=\{content\.footerTagline\} \/>\s*<SupportFab href=\{supportUrl\} runtime=\{supportRuntime\} \/>\s*<\/main>\s*<\/RespectReducedMotion>/);
// For the home's shape of each slot, the renderer is the component it had
// before, with the same props.
const renderers: Record<string, RegExp> = {
  hero: /hero: \(slot\) => \(slot\.media === "video" \? <Hero stats=\{slot\.stats\} copy=\{slot\.copy\} \/> : <DoorHero \{\.\.\.slot\} \/>\)/,
  proofStrip: /proofStrip: \(slot\) => \("facts" in slot \? <FactStrip [^>]*\/> : <IntegrationsStrip \/>\)/,
  showcase: /showcase: \(slot\) => <OutboundCalling copy=\{slot\.copy\} \/>,/,
  contract: /contract: \(slot\) => <ContractSection \{\.\.\.slot\} \/>/,
  demo: /demo: \(slot\) => <TryDemo demo=\{slot\.demo\} \/>/,
  how: /how: \(slot\) => \("steps" in slot \? <LandingSteps \{\.\.\.slot\} \/> : <Journey \/>\)/,
  // FeatureBentoSection = FeatureBento + its mock labels resolved server-side.
  features: /features: \(\) => <FeatureBentoSection \/>/,
  modules: /modules: \(slot\) => <SixModules \{\.\.\.slot\} \/>/,
  useCases: /useCases: \(slot\) => \("items" in slot \? <LandingUseCases \{\.\.\.slot\} \/> : <Industries \/>\)/,
  proof: /proof: \(\) => <Proof \/>/,
  pricing: /pricing: \(\) => <Pricing \/>/,
  talk: /talk: \(slot, ctx\) => <TalkToUs \{\.\.\.slot\} href=\{ctx\.supportUrl\} runtime=\{ctx\.supportRuntime\} \/>/,
  trust: /trust: \(\) => <TrustStrip \/>/,
  faq: /faq: \(slot\) => \("items" in slot \? <FAQ [^>]*\/> : <FAQ faqKeys=\{slot\.keys\} \/>\)/,
  cta: /cta: \(slot\) => \("copy" in slot \? <CTA copy=\{slot\.copy\} \/> : <CTA \/>\)/,
};
for (const id of HOME_SLOT_ORDER) assert.match(homePage, renderers[id], `renderer for ${id}`);

// The video path is the home's hero as it was: Hero.tsx still plays the
// local video over its poster, and DoorHero never mounts a video.
const hero = marketing("Hero");
assert.match(hero, /const HERO_VIDEO = "\/videos\/hero-bg-960\.mp4";/);
assert.match(hero, /<motion\.video[\s\S]*poster=\{HERO_POSTER\}[\s\S]*src=\{HERO_VIDEO\}/);
assert.match(hero, /className="absolute left-0 top-0 -z-30 h-\[125%\] w-\[125%\] object-cover object-left-top"/);
assert.match(hero, /className="relative isolate overflow-hidden pt-32 pb-32 sm:pt-40 sm:pb-40 lg:min-h-\[88vh\]"/);
const doorHero = src("components/marketing/landing/DoorHero.tsx");
assert.doesNotMatch(doorHero, /<video|motion\.video|\.mp4/);

// 2. Anchor ids carried by the section components (nav links and #demo CTA).
const anchors: Array<[string, string]> = [
  ["TryDemo", 'id="demo"'],
  ["Journey", 'id="how"'],
  ["FeatureBento", 'id="features"'],
  ["Industries", 'id="industries"'],
  ["Proof", 'id="performance"'],
  ["Pricing", 'id="pricing"'],
  ["TrustStrip", 'id="security"'],
  ["FAQ", 'id="faq"'],
];
for (const [component, id] of anchors) assert.ok(marketing(component).includes(id), `${component} keeps ${id}`);

// 3. Prop defaults = the values the components had hard-coded.
assert.deepEqual(DEFAULT_HERO_STATS, [
  { value: "24/7", labelKey: "availability", delay: 0.85 },
  { value: "3", labelKey: "languages", delay: 1.01 },
  { value: "∞", labelKey: "calls", delay: 1.09 },
]);
assert.deepEqual(DEFAULT_FAQ_KEYS, ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8"]);
assert.equal(DEFAULT_DEMO, "voiceAgent");
assert.equal(RECEPTIONIST_HOME.hero?.stats, DEFAULT_HERO_STATS);
assert.equal(RECEPTIONIST_HOME.faq?.keys, DEFAULT_FAQ_KEYS);
assert.equal(RECEPTIONIST_HOME.demo?.demo, DEFAULT_DEMO);
assert.match(marketing("Hero"), /stats = DEFAULT_HERO_STATS/);
assert.match(marketing("FAQ"), /faqKeys = DEFAULT_FAQ_KEYS/);
assert.match(marketing("TryDemo"), /demo = DEFAULT_DEMO/);
// VoiceAgent is still imported by the client TryDemo, not by the server page.
assert.match(marketing("TryDemo"), /^"use client";/);
assert.match(marketing("TryDemo"), /import VoiceAgent from "@\/components\/VoiceAgent";/);
assert.doesNotMatch(homePage, /VoiceAgent/);

// 4. page.tsx renders through the content object and reads no data: it is
//    prerendered, and the prices are fetched on the client.
const page = src("app/[locale]/page.tsx");
assert.match(page, /return <HomePage content=\{RECEPTIONIST_HOME\} supportUrl=\{supportWhatsappUrl\("reception", locale\)\} supportRuntime=\{\{ site: "reception", locale \}\} \/>;/);
assert.doesNotMatch(page, /getPlanPricingMap|DEFAULT_PLAN_PRICING|revalidate/);
assert.match(page, /setRequestLocale\(locale\);/);
assert.doesNotMatch(page, /<(Hero|FAQ|TryDemo|Journey|Pricing|Nav|Footer)\b/);

console.log("ALL HOME-SLOTS TESTS PASSED");
