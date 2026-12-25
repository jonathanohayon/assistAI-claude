// The voices' NAMES on every site (VP 14/12, the reception PR after #665):
//   1. SCAN: no « Voix {n} » / "Voice {n}" / « קול {n} » (a placeholder or a
//      figure) in any messages file, any site, any locale; and no import or
//      call of the old numberings (VOICE_ORDER, voiceNumber, an option's
//      `.number` read as a voice number) anywhere in app / components / lib /
//      scripts. Mutants: a planted « Voix 3 » → RED; a planted voiceNumber
//      call → RED.
//   2. ONE helper: the reception wording « {name} · féminine » (fr / en / he)
//      from lib/voice/voice-label.ts, the name from the ONE map.
//   3. HEBREW: the name stays Latin, isolated left-to-right (U+2066 … U+2069),
//      FIRST in reading order, the « · » after the isolate; asserted on the he
//      render (the hook, the hero). Mutant: the name without isolation → RED.
//   4. THEY-DIFFERED: for every engine and every stored voice, the status card
//      (hero) and the « Voix » tile show the SAME label (config-form passes the
//      tile's summary to the hero). Presence: the OLD hero rule (the stored
//      OpenAI voice's own label) disagrees with the tile on some engine → the
//      comparison sees it.
// Source + render only, no DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/reception-voice-names.test.ts
// The harness first: Node loads no CSS (the reception voice module imports its theme).
import "./lib/voice-order-harness";
import assert from "node:assert/strict";
import { cardVoices } from "../../components/voice-module/VoiceCards";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { HeroSection } from "../../app/[locale]/dashboard/config/hero-section";
import { useVoiceLabel } from "../../lib/use-voice-label";
import { engineVoices } from "../../lib/voice/catalogue";
import { tenantVoiceChoice } from "../../lib/voice/choice";
import { VOICE_DISPLAY_NAMES } from "../../lib/voice/display-names";
import { VOICE_GENDER, VOICE_IDS } from "../../lib/voice/stored-voice-names";
import { currentInboundVoice } from "../../lib/voice/store";
import { receptionSummaryText } from "../../components/voice-module-adapters/reception";
import { CLIENT_DEFAULT_VOICE } from "../../components/bricks/voice/voice-client";
import { storedVoiceLabel, voiceCatalogueId } from "../../lib/voice/reception-voice-label";
import { DEFAULT_VOICE_CATALOGUE_ID, LRI, PDI, VOICE_DISPLAY_ORDER, voiceLabel, voiceName } from "../../lib/voice/voice-label";
import { choiceVoices, hydrateVoice } from "../../components/bricks/voice/voice-ui";
import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import { WOW_PREVIEW_SURFACE } from "../../components/voice-module-adapters/wow-preview";
import { outboundAgentSurface } from "../../components/voice-module-adapters/outbound-agent";
import { vmText } from "../../components/voice-module/messages";
import { VoicePicker } from "../../components/vox/VoicePicker";
import { voxMessages } from "../../components/vox/i18n";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { voiceSlug } from "../../lib/voice/voice-label";
import { voxDrawnVoices, voxPickableVoices, voxVoiceChoiceView } from "../../components/vox/voices";
import { catalogueVoice } from "../../lib/voice/catalogue";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { DEFAULT_VOICE_ID } from "../../lib/voice/stored-defaults";
import { slugForVoice } from "../../lib/voice/voice-slugs";
import { legacyVoiceCatalogueId as openaiCatalogueId } from "../../lib/voice/stored-voice-names";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const messagesFor = (l: Locale) => JSON.parse(read(`messages/${l}.json`));
type T = (key: string, values?: Record<string, string | number>) => string;
const tVoices = (l: Locale): T => createTranslator({ locale: l, messages: messagesFor(l), namespace: "Voices" as never }) as unknown as T;

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

function walk(dir: string, keep: (p: string) => boolean, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e === ".next" || e.startsWith(".")) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, keep, out);
    else if (keep(p)) out.push(p);
  }
  return out;
}

// ── 1. The scan ────────────────────────────────────────────────────────
/** A voice shown by a number: « Voix {n} », "Voice 3", « קול {n} » (not "Grok Voice 3.0", an engine's name). */
const VOICE_NUMBER = /(?<![\p{L}])(?:voix|voice|קול)\s+(?:\{[a-z]+\}|\d+)(?![.\d])/iu;

/** Every string of a messages tree that names a voice by a number: "<file> <key>: <value>". */
export function numberedVoiceStrings(file: string, tree: unknown, at: string[] = []): string[] {
  if (typeof tree === "string") return VOICE_NUMBER.test(tree) ? [`${file} ${at.join(".")}: ${tree}`] : [];
  if (tree && typeof tree === "object") return Object.entries(tree).flatMap(([k, v]) => numberedVoiceStrings(file, v, [...at, k]));
  return [];
}

/** The old numberings: their names, imported or called (word-bounded), or a voice option's `.number`. */
const OLD_NUMBERING = /\b(?:VOICE_ORDER|voiceNumber)\b|\b(?:chosenVoice|o|v|opt\(\w+\))\.number\b(?!E164)/;
/** The ORDERING list (lib/voice/voice-label.ts) is legal only to SORT: outside its own file, a line that names it must be an import or a sort. */
const ORDERING = /\b(?:VOICE_DISPLAY_ORDER|voiceDisplayRank)\b/;
const ORDERING_HOME = "lib/voice/voice-label.ts";
export function numberingOffenders(files: { path: string; text: string }[]): string[] {
  const out = files.filter((f) => OLD_NUMBERING.test(f.text)).map((f) => `${f.path}: ${f.text.match(OLD_NUMBERING)![0]}`);
  for (const f of files) {
    if (f.path === ORDERING_HOME) continue;
    for (const line of f.text.split("\n")) {
      const code = line.replace(/\/\/.*$/, "").trim();
      if (!ORDERING.test(code) || code.startsWith("*")) continue;
      if (/^import\b/.test(code) || /\.sort\(/.test(code)) continue;
      out.push(`${f.path}: the ordering used outside a sort: ${code}`);
    }
  }
  return out;
}

{
  const messageFiles = walk(join(ROOT, "messages"), (p) => p.endsWith(".json"));
  assert.ok(messageFiles.length >= 5, `the messages files are read (${messageFiles.length})`);
  const found = messageFiles.flatMap((p) => numberedVoiceStrings(relative(ROOT, p), JSON.parse(readFileSync(p, "utf8"))));
  assert.deepEqual(found, [], "no voice shown by a number in any messages file");
  // Mutant: a planted « Voix 3 » (and its placeholder forms) → RED; the engine's "Grok Voice 3.0" stays legal.
  for (const planted of ["Voix 3", "Voix {n} · féminine", "Voice {n}, {gender}", "Écouter la voix {n}", "קול 2 · נשי"]) {
    assert.equal(numberedVoiceStrings("mutant.json", { Voices: { display: planted } }).length, 1, `RED on « ${planted} »`);
  }
  assert.deepEqual(numberedVoiceStrings("ok.json", { a: "Grok Voice 3.0 (no Hebrew)", b: "{name} · féminine", c: "Voix premium" }), []);
  ok(`scan: ${messageFiles.length} messages files (every site, every locale), no « Voix {n} » / "Voice {n}" / « קול {n} »; a planted « Voix 3 » is RED, "Grok Voice 3.0" is not`);
}

{
  const SELF = "scripts/tests/reception-voice-names.test.ts";
  const code = ["app", "components", "lib", "scripts"]
    .flatMap((d) => walk(join(ROOT, d), (p) => /\.(?:ts|tsx|mjs|js)$/.test(p)))
    .map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }))
    .filter((f) => f.path !== SELF);
  assert.ok(code.length > 500, `the code is read (${code.length} files)`);
  assert.deepEqual(numberingOffenders(code), [], "no import / call of the old numberings");
  // Mutants: a planted voiceNumber call, a VOICE_ORDER import, an option's number → RED.
  assert.equal(numberingOffenders([{ path: "mutant.ts", text: "const n = voiceNumber(v);" }]).length, 1, "RED on a voiceNumber call");
  assert.equal(numberingOffenders([{ path: "mutant.ts", text: 'import { VOICE_ORDER } from "@/lib/voice/public";' }]).length, 1, "RED on a VOICE_ORDER import");
  assert.equal(numberingOffenders([{ path: "mutant.ts", text: 'tv("display", { n: o.number, gender: o.gender })' }]).length, 1, "RED on an option's number");
  assert.deepEqual(numberingOffenders([{ path: "ok.ts", text: "const e = c.numberE164; voiceName(o.id);" }]), []);
  // The ordering list: a sort is legal; a label built from a place in it → RED.
  assert.deepEqual(numberingOffenders([{ path: "ok.ts", text: 'import { voiceDisplayRank } from "@/lib/voice/voice-label";\nlist.sort((a, b) => voiceDisplayRank(a.id) - voiceDisplayRank(b.id));' }]), []);
  assert.equal(numberingOffenders([{ path: "mutant.ts", text: 'const label = t("display", { n: VOICE_DISPLAY_ORDER.indexOf(id) + 1 });' }]).length, 1, "RED on a label from the ordering's index");
  assert.equal(numberingOffenders([{ path: "mutant.tsx", text: "<span>{`Voix ${voiceDisplayRank(v.id) - 999}`}</span>" }]).length, 1, "RED on a figure from the sort key");
  ok(`scan: ${code.length} source files, no VOICE_ORDER / voiceNumber / option .number; a planted voiceNumber call is RED`);
}

// ── 1b. The ORDER: today's display order kept on every site (the numbers went, not the order) ──
{
  // main's VOICE_ORDER (the old numbering's sequence), as a fixture.
  const MAIN_VOICE_ORDER = ["marin", "cedar", "coral", "sage", "shimmer", "nova", "ballad", "verse", "alloy", "echo", "ash", "fable", "onyx"];
  assert.deepEqual([...VOICE_DISPLAY_ORDER], MAIN_VOICE_ORDER.map((n) => openaiCatalogueId(n)), "the ordering list IS main's sequence, by our ids");
  // main's « Voix N » (lib/voice/choice.ts voiceNumber on main), as a fixture: the vox sort key it used.
  const mainNumber = (id: string) => {
    const v = catalogueVoice(id)!;
    return v.engine === "openai" ? MAIN_VOICE_ORDER.indexOf(v.name) + 1 : Number(id.slice("voice-".length)) - (v.engine === "gemini" ? 200 : 300);
  };
  // main's reception short list (components/bricks/voice/voice-ui.ts choiceVoices on main): recommended, F | M interleaved in the served order, then the rest.
  const mainReception = (opts: readonly { id: string; gender: "f" | "m"; recommended: boolean }[]) => {
    const rec = opts.filter((o) => o.recommended);
    const f = rec.filter((o) => o.gender === "f");
    const m = rec.filter((o) => o.gender === "m");
    const out: string[] = [];
    for (let i = 0; i < Math.max(f.length, m.length); i++) {
      if (f[i]) out.push(f[i].id);
      if (m[i]) out.push(m[i].id);
    }
    return [...out, ...opts.filter((o) => !o.recommended).map((o) => o.id)];
  };
  const shown: string[] = [];
  for (const engine of ["openai", "gemini", "xai"] as const) {
    const served = tenantVoiceChoice(DEFAULT_VOICE, engine);
    // The page gets the voices by slug (#666), in the order the server sorted them.
    const vox = voxPickableVoices(voxVoiceChoiceView(served)).map((o) => o.slug);
    const voxMain = served.options.filter((o) => o.recommended).sort((a, b) => mainNumber(a.id) - mainNumber(b.id)).map((o) => voiceSlug(o.id));
    assert.deepEqual(vox, voxMain, `${engine}: the vox picker's order == main's`);
    // 25/12: DRAWN in the agent page's order (feminine left, masculine right), through the cards' own function.
    const view = voxVoiceChoiceView(served)!;
    const agentPage = cardVoices(view.options.map((o) => ({ id: o.slug, name: o.label, gender: o.gender === "f" ? ("female" as const) : ("male" as const), featured: o.recommended })), { gender: "all", showAll: false, selected: null }).map((v) => v.id);
    const drawn = voxDrawnVoices(view).map((o) => o.slug);
    assert.deepEqual(drawn, agentPage, `${engine}: the set-up draws its voices in the agent page's order`);
    assert.deepEqual([...drawn].sort(), [...vox].sort(), `${engine}: the same voices`);
    const reception = choiceVoices(served, { gender: "all", showAll: true, selected: null }).map((o) => o.id);
    assert.deepEqual(reception, mainReception(served.options), `${engine}: the reception picker's order == main's`);
    shown.push(`${engine} vox ${voxPickableVoices(voxVoiceChoiceView(served)).map((o) => o.label).join(", ")}`);
  }
  assert.deepEqual(shown[0], "openai vox Liat, Noam, Dana, Shani, Adam, David", "OpenAI on vox: today's order");
  ok(`order kept: vox + reception == main for openai / gemini / xai (${shown[0]})`);
}

// ── 1c. Supplier-free: the shared helper and the vox / public pickers never import the OpenAI table ──
{
  const imports = (p: string) => [...read(p).matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imports("lib/voice/voice-label.ts"), ["./display-names"], "the shared helper imports the name map only");
  for (const f of ["components/vox/voice-label.ts", "components/vox/voices.ts", "components/marketing/FeatureBento.tsx"]) {
    const bad = imports(f).filter((m) => /voice\/(?:public|catalogue|reception-voice-label)|use-voice-label|voice-tuning/.test(m));
    assert.deepEqual(bad, [], `${f}: no supplier voice table reaches this page through an import`);
  }
  ok("the shared helper imports the name map only; vox and the home mock import no supplier voice table");
}

// ── 2. One helper, the reception wording ─────────────────────────────────
{
  const want: Record<Locale, [string, string]> = {
    fr: ["Liat · féminine", "Noam · masculine"],
    en: ["Liat · female", "Noam · male"],
    he: [`${LRI}Liat${PDI} · נשי`, `${LRI}Noam${PDI} · גברי`],
  };
  for (const l of LOCALES) {
    const t = tVoices(l);
    const rtl = l === "he";
    // A stored OpenAI voice (legacy columns) reaches the browser as its slug (#666, server-side) and names the same voice as our id.
    assert.deepEqual([storedVoiceLabel(t, slugForVoice("marin")!, undefined, rtl), storedVoiceLabel(t, slugForVoice("cedar")!, undefined, rtl)], want[l], `${l}: stored names, served as slugs`);
    assert.equal(storedVoiceLabel(t, "marin", undefined, rtl), messagesFor(l).Voices.custom, `${l}: the client never maps a supplier name (no table of them client-side)`);
    assert.deepEqual([voiceLabel(t, "voice-101", "f", rtl), voiceLabel(t, "voice-102", "m", rtl)], want[l], `${l}: our ids`);
    assert.equal(voiceLabel(t, "voice-999", "f", rtl), messagesFor(l).Voices.custom, `${l}: an id we cannot name → « custom », never a number`);
    for (const id of Object.keys(VOICE_DISPLAY_NAMES)) assert.doesNotMatch(voiceLabel(t, id, "f", rtl), /\d/, `${l} ${id}: no figure`);
  }
  // Every OpenAI voice name and our id agree (the ONE OpenAI order).
  for (const v of engineVoices("openai")) assert.equal(voiceName(voiceCatalogueId(slugForVoice(v.name)!)!), voiceName(v.id), v.name);
  assert.equal(DEFAULT_VOICE_CATALOGUE_ID, openaiCatalogueId(DEFAULT_VOICE_ID), "the default voice's id agrees");
  ok("one helper: « Liat · féminine » / « Liat · female » / « Liat · נשי », the same for a stored OpenAI voice and our id; an unnamed id → « custom »");
}

// ── 3. Hebrew: the name isolated left-to-right, first ────────────────────
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const wrap = (l: Locale, el: ReactNode) => renderToStaticMarkup(createElement(Intl, { locale: l, messages: messagesFor(l), timeZone: "UTC" }, el));

/** The label's problem in a right-to-left page, or null: the name must sit, first, inside one LRI … PDI, the « · » after it. */
export function rtlProblem(label: string, name: string): string | null {
  if (!label.startsWith(`${LRI}${name}${PDI}`)) return `the name is not first and isolated: ${JSON.stringify(label)}`;
  const sep = label.indexOf("·");
  if (sep >= 0 && sep < label.indexOf(PDI)) return "the separator sits inside the isolate";
  return null;
}

{
  function Probe({ id }: { id: string }) {
    return createElement("span", { "data-probe": "" }, useVoiceLabel()(id));
  }
  const he = wrap("he", createElement(Probe, { id: "liat" }));
  const shown = he.match(/<span data-probe="">([^<]*)<\/span>/)![1];
  assert.equal(rtlProblem(shown, "Liat"), null, "he: the hook's label isolates the name, first");
  assert.equal(shown, `${LRI}Liat${PDI} · נשי`, "he: the Latin name, the Hebrew gender word");
  for (const l of ["fr", "en"] as const) {
    const s = wrap(l, createElement(Probe, { id: "liat" }));
    assert.ok(!s.includes(LRI) && !s.includes(PDI), `${l}: no isolate marks left-to-right`);
  }
  // The he hero (status card) carries the same isolated label.
  const hero = wrap("he", createElement(HeroSection, { supportUrl: null, primaryPhone: null, lastUpdatedLabel: "", planLabel: "Pro", voiceLabel: shown, currentLangLabel: "—" }));
  assert.ok(hero.includes(`${LRI}Liat${PDI} · נשי`), "he: the status card shows the isolated name");
  // Mutant: the name without isolation (or with the separator inside) → RED.
  assert.ok(rtlProblem("Liat · נשי", "Liat"), "RED: no isolation");
  assert.ok(rtlProblem(`נשי · ${LRI}Liat${PDI}`, "Liat"), "RED: the name not first");
  assert.ok(rtlProblem(`${LRI}Liat · ${PDI}נשי`, "Liat"), "RED: the separator inside the isolate");
  // The home's mock: the name in <bdi dir="ltr">.
  assert.match(read("components/marketing/FeatureBento.tsx"), /<bdi dir="ltr">\{voiceName\(DEFAULT_VOICE_CATALOGUE_ID\)\}<\/bdi>/, "home mock: the name isolated");
  ok("he: « Liat · נשי » (LRI … PDI, the plain-text <bdi dir=ltr>): name first, Latin, the « · » outside; fr / en carry no marks; the he hero shows it; mutants RED");
}

// ── 4. They can't differ: the status card == the tile, every engine ──────
{
  const row = (engine: "openai" | "gemini" | "xai", voice: string) => ({
    voice, model: "gpt-realtime-2", speed: 1, realtimeProvider: engine, voiceProfile: null, noiseReductionLevel: 8, voiceConfig: null,
  });
  const form = read("app/[locale]/dashboard/config-form.tsx");
  // Q2 (VP 17/12): the tile's summary is the voice MODULE's string (one source, no gender), the hero shows the same.
  assert.match(form, /const voiceSummary = receptionSummaryText\(moduleLocale\(locale\), \{ value: voice, isAdmin, choice: voiceChoice, nameOf: voiceNameOf \}\);/, "the tile's summary: the module's string");
  assert.match(form, /summary: voiceSummary,/, "the tile shows it");
  assert.match(form, /voiceLabel=\{voiceSummary\}/, "the hero shows the SAME value");
  assert.doesNotMatch(read("app/[locale]/dashboard/config/hero-section.tsx"), /useVoiceLabel\(|from "@\/lib\/(?:use-voice-label|voice\/voice-label)"/, "the hero computes no label of its own");
  let compared = 0;
  let oldDisagreed = 0;
  for (const l of LOCALES) {
    const t = tVoices(l);
    const rtl = l === "he";
    for (const engine of ["openai", "gemini", "xai"] as const) {
      for (const stored of VOICE_IDS) {
        const voice = currentInboundVoice(null, row(engine, stored));
        const choice = tenantVoiceChoice(voice, engine);
        // The browser holds the stored voice by its slug (config-page.tsx browserVoice).
        const tile = receptionSummaryText(l, { value: { ...CLIENT_DEFAULT_VOICE, voiceId: slugForVoice(voice.voiceId)! }, isAdmin: false, choice });
        // The hero renders what config-form hands it: the tile's summary.
        const hero = wrap(l, createElement(HeroSection, { supportUrl: null, primaryPhone: null, lastUpdatedLabel: "", planLabel: "Pro", voiceLabel: tile, currentLangLabel: "—" }));
        assert.ok(hero.includes(tile.replace(/&/g, "&amp;")), `${l} ${engine} ${stored}: the hero shows the tile's label « ${tile} »`);
        assert.doesNotMatch(tile, /\d/, `${l} ${engine} ${stored}: a name, never a number`);
        compared++;
        // Presence: the OLD hero rule (the stored OpenAI voice's own label).
        const oldHero = voiceLabel(t, openaiCatalogueId(voice.voiceId), VOICE_GENDER[voice.voiceId] ?? "other", rtl);
        if (oldHero !== tile) oldDisagreed++;
      }
    }
  }
  assert.ok(oldDisagreed > 0, "presence: the old hero rule disagrees with the tile somewhere (the sensor can see a difference)");
  ok(`they can't differ: ${compared} cases (3 locales × 3 engines × ${VOICE_IDS.length} stored voices), the hero == the tile; the old hero rule differed in ${oldDisagreed}`);
}

// ── 5. The pickers' stable value: the voice's NAME SLUG (« liat »), no engine ──
const SUPPLIER_NAMES = VOICE_CATALOGUE.map((v) => v.name);
/** The voice cards of a rendered voice module (VoiceBrick's before the follow-up PR): [data-voice-id, aria-label, lead line, second line]. */
function voiceCards(html: string): string[][] {
  const unesc = (x: string) => x.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  return [
    ...html.matchAll(
      /<button[^>]*role="radio"[^>]*aria-label="([^"]*)"[^>]*data-voice-id="([^"]*)"[^>]*><span class="min-w-0 flex-1"><span class="block truncate text-sm font-semibold">([^<]*)<\/span><span class="block truncate text-xs font-medium[^"]*">([^<]*)<\/span>/g,
    ),
  ].map((m) => [m[2], unesc(m[1]), unesc(m[3]), unesc(m[4])]);
}

/** A rendered picker's problems: every value / data-voice / data-listen / data-id must be a known slug; no our-id, no supplier name, anywhere. */
export function pickerProblems(html: string, slugs: ReadonlySet<string>): string[] {
  const out: string[] = [];
  // The module's card attributes too (data-voice-id / data-voice-card / data-voice-listen), never its other data-voice-*.
  for (const m of html.matchAll(/\b(value|data-voice|data-listen|data-id|data-voice-id|data-voice-card|data-voice-listen)="([^"]*)"/g)) {
    if (m[1] === "value" && !/type="radio"/.test(html.slice(Math.max(0, m.index - 120), m.index))) continue;
    if (!slugs.has(m[2])) out.push(`${m[1]}="${m[2]}" is not a voice's name slug`);
  }
  const ids = html.match(/voice-[123]\d\d/g);
  if (ids) out.push(`our ids in the page: ${[...new Set(ids)].join(", ")}`);
  for (const n of SUPPLIER_NAMES) if (new RegExp(`(?<![\\p{L}-])${n}(?![\\p{L}-])`, "u").test(html.replace(/<[^>]*\bclass="[^"]*"/g, ""))) out.push(`supplier voice name « ${n} »`);
  return out;
}
{
  const slugSet = new Set(VOICE_CATALOGUE.map((v) => voiceSlug(v.id)));
  assert.equal(slugSet.size, VOICE_CATALOGUE.length, "one slug per voice, none alike");
  for (const v of VOICE_CATALOGUE) assert.match(voiceSlug(v.id), /^[a-z]+$/, `${v.id}: lower-case ASCII`);
  assert.equal(voiceSlug("voice-101"), "liat");
  let pickers = 0;
  // The module's gender filter (its data-id): all / female / male.
  const GENDER_FILTER = new Set(["all", "female", "male"]);
  const receptionSet = new Set([...slugSet, ...GENDER_FILTER]);
  for (const engine of ["openai", "gemini", "xai"] as const) {
    const served = tenantVoiceChoice(DEFAULT_VOICE, engine);
    // vox (fr / en): the wizard's and the agent page's picker.
    for (const l of ["fr", "en"] as const) {
      const choice = voxVoiceChoiceView(served)!;
      const html = renderToStaticMarkup(createElement(VoxIntlProvider as unknown as ComponentType<{ locale: string; messages: unknown; children?: ReactNode }>, { locale: l, messages: voxMessages(l) }, createElement(VoicePicker, { idPrefix: "p", choice, value: choice.options[0].slug, onChange() {}, labelledBy: "x" })));
      const values = [...html.matchAll(/<input type="radio"[^>]*value="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(values, voxDrawnVoices(choice).map((o) => o.slug), `vox ${engine} ${l}: each radio's value == its voice's slug`);
      assert.ok(!/voice-[123]\d\d/.test(JSON.stringify(choice)), `vox ${engine} ${l}: no id of ours in the page's choice (#666)`);
      assert.deepEqual([...html.matchAll(/data-voice="([^"]*)"/g)].map((m) => m[1]), values, `vox ${engine} ${l}: data-voice == the slug`);
      assert.deepEqual(pickerProblems(html, slugSet), [], `vox ${engine} ${l}`);
      pickers++;
    }
    // reception (fr / en / he): the receptionist's picker, every voice shown.
    for (const l of LOCALES) {
      const html = wrap(l, createElement(ReceptionVoiceModule, { value: hydrateVoice(null), onChange() {}, isAdmin: false, choice: served }));
      // The voice cards (the gender filter's own radios, all / female / male, are not voices).
      const cards = [...html.matchAll(/role="radio"[^>]*data-voice-id="([^"]*)"/g)].map((m) => m[1]).filter((x) => !GENDER_FILTER.has(x));
      assert.ok(cards.length >= 4, `sensor: reception ${engine} ${l}: the cards are read (${cards.length})`);
      assert.deepEqual(cards, choiceVoices(served, { gender: "all", showAll: false, selected: null }).map((o) => voiceSlug(o.id)), `reception ${engine} ${l}: each card's data-id == its voice's slug`);
      assert.deepEqual(pickerProblems(html, receptionSet), [], `reception ${engine} ${l}`);
      // Each card (VP 15/12): the NAME on the lead line, the gender under it, no tone word; the radio's
      // accessible name reads « Liat, Féminine ».
      const want = choiceVoices(served, { gender: "all", showAll: false, selected: null }).map((o) => {
        const name = l === "he" ? `${LRI}${voiceName(o.id)}${PDI}` : voiceName(o.id)!;
        const gender = vmText(l, o.gender === "m" ? "genderMale" : "genderFemale");
        return [voiceSlug(o.id), `${name}, ${gender}`, name, gender];
      });
      assert.deepEqual(voiceCards(html), want, `reception ${engine} ${l}: each card is name + gender`);
      pickers++;
    }
  }
  // The outbound list (no choice: stored OpenAI voices; the outbound editor's and the « wow » preview's surfaces):
  // the slug, never the supplier name.
  const outbound = wrap("fr", createElement(ReceptionVoiceModule, { value: hydrateVoice(null), onChange() {}, isAdmin: false, surface: outboundAgentSurface(null) }));
  assert.ok(/data-voice-id="liat"/.test(outbound), "outbound: « marin » is drawn as data-voice-id=\"liat\"");
  const wow = wrap("fr", createElement(ReceptionVoiceModule, { value: hydrateVoice(null), onChange() {}, isAdmin: false, surface: WOW_PREVIEW_SURFACE }));
  assert.deepEqual(pickerProblems(wow, receptionSet), [], "wow preview");
  assert.deepEqual(pickerProblems(outbound, receptionSet), [], "outbound");
  const liat = voiceCards(outbound).find((c) => c[0] === "liat");
  assert.deepEqual(liat, ["liat", "Liat, Féminine", "Liat", "Féminine"], "outbound: the card is name + gender too");
  // Mutant: a tone word back on the lead line → RED.
  const toned = outbound.replace('font-semibold">Liat</span>', 'font-semibold">Souriante, posée</span>');
  assert.notDeepEqual(voiceCards(toned).find((c) => c[0] === "liat"), liat, "RED: a tone word on the card");
  // Mutants: the index, our id, a supplier name → RED.
  const good = '<input type="radio" name="p" value="liat"/><div data-voice="liat"></div>';
  assert.deepEqual(pickerProblems(good, slugSet), []);
  assert.ok(pickerProblems(good.replace('value="liat"', 'value="1"'), slugSet).length > 0, "RED: the row's index");
  assert.ok(pickerProblems(good.replace('data-voice="liat"', 'data-voice="voice-101"'), slugSet).length > 0, "RED: our id");
  assert.ok(pickerProblems(good.replace('value="liat"', 'value="marin"'), slugSet).length > 0, "RED: a supplier name");
  assert.ok(pickerProblems(`${good}<span>Kore</span>`, slugSet).length > 0, "RED: a supplier name in the text");
  ok(`picker values: ${pickers} rendered pickers (vox fr/en, reception fr/en/he, 3 engines) + the outbound list: value / data-voice / data-id == the voice's slug; no our-id, no supplier name; mutants (index, our id, supplier name) RED`);
}

console.log(`reception-voice-names: all assertions passed (${passed} groups)`);
