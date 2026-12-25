// Copy keys removed with the plain-words pass (15/11): the Live Test panel's
// kicker (LiveTest.kicker) and two keys no component ever read
// (DashboardConfig.pageSubtitle, DashboardConfig.instructionsLabel). Proves
// they are gone from fr/en/he AND that no source file still reads them, so
// next-intl can't render a raw key on a tenant screen.
// Public pass (audit section D): Hero.stats.latency (the hero shows
// availability, languages and calls) and the whole HowItWorks namespace
// (replaced by Journey), neither rendered anywhere.
// Unread name keys (16/11): DashboardConfig.greetingHint,
// Signup.displayNamePlaceholder and DashboardConfig.wowAgentNamePlaceholder.
// DashboardCampaigns keeps its own greetingHint, which is read.
// Home voice mock (16/11): VoiceStudio.sliders.* (warmth, formality, energy,
// speed). The voice card now shows the Voice tile's own settings
// (components/marketing/feature-mock-settings.ts).
// "Start here" badge (22/11, VP): DashboardConfig.tileStartHere. No tile is
// highlighted on any door; the setup checklist is the guide.
// Connect product name (22/11): Email.usageWarning.entryConnect. The email
// names the product from DashboardNav.connect, its one key.
// Sales product name (22/11): Email.usageWarning.entrySales, same reason
// (DashboardNav.sales, "Centre d'appels").
// Its campaigns header eyebrow (DashboardCampaigns.kicker, "Centre d'appels"):
// it repeated the page's own title above "Campagnes sortantes".
// Sign-up badge per door (23/11, VP): Signup.freeBadge ("free trial, all
// features": untrue, a trial grants reception only) and the short-lived
// Signup.freeBadgeReception. Replaced by Signup.trialBadge (reception) and
// Signup.accountBadge (connect / sales).
// Onboarding welcome title (23/11, VP): Onboarding.welcomeTitle ("Bienvenue.
// {product} ouvre bientôt.", with DashboardNav.<door>). Replaced by one key per
// door, no interpolation: Onboarding.welcomeTitleConnect / welcomeTitleSales.
// The older "Qui répond au téléphone" card (23/11, founder): the whole
// AgentBrain namespace, card removed for everyone ("Votre agent IA" covers it).
// The connect checklist step renamed after what it opens (clientAgent, the
// "Votre agent IA" brick, not the AgentUrl card): DashboardSetup.agentUrlTitle
// / agentUrlDesc / agentUrlCta became clientAgentTitle / Desc / Cta.
// The "import contacts" step's upsell (23/11, VP): DashboardSetup.contactsLockedDesc
// ("Inclus dans le plan {plan}") and contactsLockedCta ("Voir l'offre"). The
// step follows the menu now; a "try" preview uses DashboardNav.previewOffer.
// Neutral sign-up (04/12, VP): the password is chosen AFTER the code, on the
// code page (VerifyEmail.passwordLabel …); the sign-up form asks the e-mail
// only, so Signup.passwordLabel / Signup.passwordHint are gone.
// Trust strip (07/12, VP): only present facts. Security.badges.rgpd / hds /
// e2e / audit / eu / soc2 are gone (SOC 2, HDS, TLS 1.3, Paris + Francfort);
// the strip reads hosting / passwords / https / noAds.
// Vox try card (14/12, VP): Vox.tryAgent.note / noteSample (« Tamara enverra
// une requête d'essai… »). The card keeps only the approved status line
// (Vox.tryAgent.status). Vox keys live in messages/vox/{fr,en}.json and are
// read under the "Vox" namespace as t("tryAgent.note").
// Run with:  npx tsx scripts/tests/removed-copy-keys.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const REMOVED: Array<[namespace: string, key: string]> = [
  ["LiveTest", "kicker"],
  ["DashboardConfig", "pageSubtitle"],
  ["DashboardConfig", "instructionsLabel"],
  ["Hero", "stats.latency"],
  ["DashboardConfig", "greetingHint"],
  ["Signup", "displayNamePlaceholder"],
  ["DashboardConfig", "wowAgentNamePlaceholder"],
  ["VoiceStudio", "sliders.warmth"],
  ["VoiceStudio", "sliders.formality"],
  ["VoiceStudio", "sliders.energy"],
  ["VoiceStudio", "sliders.speed"],
  ["DashboardConfig", "tileStartHere"],
  ["Email", "usageWarning.entryConnect"],
  ["Email", "usageWarning.entrySales"],
  ["DashboardCampaigns", "kicker"],
  // 15/12: two unused keys with « (s) » plurals (« Site(s) web de référence », « le(s) site(s) »), rendered nowhere.
  ["DashboardCampaigns", "knowledgeUrlsLabel"],
  ["DashboardCampaigns", "knowledgeError"],
  ["Signup", "freeBadge"],
  ["Signup", "freeBadgeReception"],
  ["Onboarding", "welcomeTitle"],
  ["DashboardSetup", "agentUrlTitle"],
  ["DashboardSetup", "agentUrlDesc"],
  ["DashboardSetup", "agentUrlCta"],
  ["DashboardSetup", "contactsLockedDesc"],
  ["DashboardSetup", "contactsLockedCta"],
  ["Signup", "passwordLabel"],
  ["Signup", "passwordHint"],
  ["Security", "badges.rgpd"],
  ["Security", "badges.hds"],
  ["Security", "badges.e2e"],
  ["Security", "badges.audit"],
  ["Security", "badges.eu"],
  ["Security", "badges.soc2"],
  // Reception connectors list (VP 14/12, as vox M10): the one unreachable line became one per role
  // (ConnectorsList.unreachableByRole.{lead,voice}); « répond seule » was false for a voice agent.
  ["ConnectorsList", "unreachableNote"],
  // Reception voice cards (VP 15/12): the per-voice tone words, by name (desc) and by id (voiceDesc). Nobody chose
  // them by listening; a card shows name + gender. scripts/tests/voice-descriptors-guard.test.ts keeps them out.
  ["VoiceBrick", "desc"],
  ["VoiceBrick", "voiceDesc"],
];
// Vox keys removed (messages/vox/<l>.json, namespace "Vox"; key relative to it).
// account.agents.unreachable: M10 (VP 14/12) split it by role (account.agents.unreachableByRole.{lead,voice}).
// account.voiceStyle.mic.{title,rowLabel,lede}: PR 4b (VP 14/12) moved « Tester au micro » from its own panel
// in « Voix et style » to the agent page's header (the button is its own title; the hint stays).
// account.voiceStyle.mic.lines.{autoStop,counted}: VP 14/12 merged them into ONE line (mic.limitCost).
// account.voiceStyle.mic.lines.notRecorded: #687 replaced it with mic.lines.record (« not recorded » was untrue:
// a mic test keeps an is_test calls row with its date and length).
// account.voiceStyle.mic.error.*: their one reader, components/vox/MicTest.tsx (unmounted since the voice module's
// mic card, VP 16/12), is deleted; the module words those errors itself (components/voice-module/test-messages.ts).
// account.wizard.details.{sampleAgentQuestion,sampleAgentUse}: VP 15/12 replaced the wizard's « Pas encore
// d'agent ? Utiliser l'agent d'exemple » with ONE offer, the sample address row (account.sampleAddress.*).
// account.sampleAddress.*: Jonathan 23/12, the row became the question « Quel agent Tamara doit-elle interroger ? » (account.agentChoice.*).
// account.voiceStyle.mic.idle, account.wizard.details.problem.url.unsafe: 25/12, a button that no longer exists (the live
// test card is quoted by its own title); a refused address now says why (…url.{local,not_found}).
const VOX_REMOVED = ["account.voiceStyle.mic.idle", "account.wizard.details.problem.url.unsafe", "account.sampleAddress.label", "account.sampleAddress.use", "account.sampleAddress.placeholder", "account.wizard.details.sampleAgentQuestion", "account.wizard.details.sampleAgentUse", "tryAgent.note", "tryAgent.noteSample", "account.agents.unreachable", "account.voiceStyle.mic.title", "account.voiceStyle.mic.rowLabel", "account.voiceStyle.mic.lede", "account.voiceStyle.mic.lines.autoStop", "account.voiceStyle.mic.lines.counted", "account.voiceStyle.mic.lines.notRecorded", "account.voiceStyle.mic.error"];
// Whole namespaces removed: no translator may be bound to them.
const REMOVED_NAMESPACES = ["HowItWorks", "AgentBrain"];
const at = (m: Record<string, unknown>, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], m);

// 1. Gone from the three message files.
for (const l of ["fr", "en", "he"]) {
  const m = JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"));
  for (const [ns, key] of REMOVED) assert.equal(at(m, `${ns}.${key}`), undefined, `${l}: ${ns}.${key} removed`);
  for (const ns of REMOVED_NAMESPACES) assert.equal(m[ns], undefined, `${l}: namespace ${ns} removed`);
}

for (const l of ["fr", "en"]) {
  const m = JSON.parse(readFileSync(join(ROOT, `messages/vox/${l}.json`), "utf8"));
  assert.ok(at(m, "Vox.tryAgent.status"), `vox ${l}: the probe reads the vox messages (Vox.tryAgent.status is there)`);
  for (const key of VOX_REMOVED) assert.equal(at(m, `Vox.${key}`), undefined, `vox ${l}: Vox.${key} removed`);
}
/** A vox source reading a removed key: the quoted key (t("tryAgent.note")) or the Vox-qualified one. */
const voxKeyRead = (src: string, key: string) => new RegExp(`["'\`](?:Vox\\.)?${escapeKey(key)}["'\`]`).test(src);
function escapeKey(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 2. No source file reads them. A key is read either as a dotted literal
// ("LiveTest.kicker") or through a translator bound to its namespace
// (const tl = useTranslations("LiveTest"); tl("kicker")). Other namespaces
// keep their own "kicker" / "instructionsLabel" keys, which is fine.
function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(tsx?|mjs|js)$/.test(name)) yield p;
  }
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const offenders: string[] = [];
let scanned = 0;
for (const dir of ["app", "components", "lib", "hooks", "i18n"]) {
  let exists = true;
  try {
    statSync(join(ROOT, dir));
  } catch {
    exists = false;
  }
  if (!exists) continue;
  for (const file of sources(join(ROOT, dir))) {
    scanned++;
    const src = readFileSync(file, "utf8");
    for (const [ns, key] of REMOVED) {
      if (src.includes(`${ns}.${key}`)) offenders.push(`${relative(ROOT, file)}: "${ns}.${key}"`);
      const binding = new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*(?:await\\s+)?(?:useTranslations|getTranslations)\\(\\s*(?:["'\`]${ns}["'\`]|\\{[^}]*namespace:\\s*["'\`]${ns}["'\`][^}]*\\})`, "g");
      for (const [, t] of src.matchAll(binding)) {
        if (new RegExp(`\\b${escape(t)}\\(\\s*["'\`]${escape(key)}["'\`]`).test(src)) offenders.push(`${relative(ROOT, file)}: ${t}("${key}") on ${ns}`);
      }
    }
    for (const key of VOX_REMOVED) if (voxKeyRead(src, key)) offenders.push(`${relative(ROOT, file)}: reads Vox.${key}`);
    for (const ns of REMOVED_NAMESPACES) {
      if (new RegExp(`["'\`]${ns}(?:\\.\\w|["'\`])`).test(src)) offenders.push(`${relative(ROOT, file)}: reads namespace ${ns}`);
    }
    // The hero renders t(`stats.${stat.labelKey}`): a stat declared with
    // labelKey "latency" would read the removed Hero.stats.latency.
    if (/labelKey:\s*["'`]latency["'`]/.test(src)) offenders.push(`${relative(ROOT, file)}: a hero stat with labelKey "latency"`);
    // The old voice cards read t(`desc.${v}`) / t(`voiceDesc.${o.id}`) on VoiceBrick.
    const brick = /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*["'`]VoiceBrick["'`]/g;
    for (const [, t] of src.matchAll(brick)) {
      if (new RegExp(`\\b${escape(t)}(?:\\.has)?\\(\\s*["'\`](?:desc|voiceDesc)\\.`).test(src)) offenders.push(`${relative(ROOT, file)}: ${t}("desc.…" / "voiceDesc.…") on VoiceBrick`);
    }
    // The old voice card read tv(`sliders.${slider.key}`) on VoiceStudio.
    const studio = /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*["'`]VoiceStudio["'`]/g;
    for (const [, t] of src.matchAll(studio)) {
      if (new RegExp(`\\b${escape(t)}\\(\\s*["'\`]sliders\\.`).test(src)) offenders.push(`${relative(ROOT, file)}: ${t}("sliders.…") on VoiceStudio`);
    }
  }
}
assert.ok(scanned > 100, `source files scanned (${scanned})`);
assert.deepEqual(offenders, [], `removed keys still read:\n${offenders.join("\n")}`);

// 3. The probe itself catches a read (mock source).
{
  const mock = `const tl = useTranslations("LiveTest");\nreturn <p>{tl("kicker")}</p>;`;
  const [, t] = /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?useTranslations\(\s*["'`]LiveTest["'`]/.exec(mock)!;
  assert.match(mock, new RegExp(`\\b${t}\\(\\s*["'\`]kicker["'\`]`));
}

{
  // The old voice card's template read is caught too.
  const mock = 'const tv = useTranslations("VoiceStudio");\nreturn <span>{tv(`sliders.${slider.key}`)}</span>;';
  assert.match(mock, new RegExp(`\\btv\\(\\s*["'\`]sliders\\.`));
}

{
  // The old voice cards' template reads are caught (and t.has too); a neighbour key is not.
  const read = (src: string) => new RegExp(`\\bt(?:\\.has)?\\(\\s*["'\`](?:desc|voiceDesc)\\.`).test(src);
  assert.ok(read("const desc = t.has(`desc.${v}`) ? t(`desc.${v}`) : null;"));
  assert.ok(read("t(`voiceDesc.${o.id}`)"));
  assert.ok(!read('t("description")') && !read('t("genderF")'));
}

{
  // The vox probe catches a read, and not a longer key that merely starts the same.
  assert.ok(voxKeyRead('{sample ? t("tryAgent.noteSample") : t("tryAgent.title")}', "tryAgent.noteSample"));
  assert.ok(voxKeyRead("t('tryAgent.note')", "tryAgent.note"));
  assert.ok(!voxKeyRead('t("tryAgent.noteSample")', "tryAgent.note"), "tryAgent.note is not read by tryAgent.noteSample");
  assert.ok(!voxKeyRead('t("tryAgent.status")', "tryAgent.note"));
}

console.log("removed-copy-keys: ok");
