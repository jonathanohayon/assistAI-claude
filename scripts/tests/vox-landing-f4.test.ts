// J1: the vox landing in the F4 look, and its pre-generated photos.
//   - photos: components/vox/photos.ts = the files in public/vox/ = their
//     lib/public-files.ts entries; each variant is its declared width, < 150 KB,
//     and the largest one has the declared size (the <img> width/height);
//   - every <img> of the landing: same-origin /vox/ path, width + height,
//     a meaningful alt (the copy's), lazy except the hero's one;
//   - the phone scene: three agents, mock numbers, a DISABLED "Réunir mes
//     agents" that says "bientôt"; the meeting says "en construction" (both
//     off the landing since direction C, checked as rendered alone);
//   - the engine line names only default / available engines (providerStatus);
//   - J3's flagged blocks render NOTHING (the seam renders them when given);
//   - the J2 hooks are in the static markup.
// Mock data only, no DB. Run with:  npx tsx scripts/tests/vox-landing-f4.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";

import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import HomePage from "../../app/vox-site/[locale]/page";
import { voxEngineList, voxEngineNames } from "../../components/vox/engines";
import { VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES } from "../../components/vox/locales";
import { MOCK_NUMBERS } from "../../components/vox/mock";
import { PHONE_CONTACTS, PhoneScene } from "../../components/vox/PhoneScene";
import { VOX_PHOTOS, voxPhotoFiles, type VoxPhotoName } from "../../components/vox/photos";
import { Hero } from "../../components/vox/PromiseHero";
import { HowSection, MeetingSection } from "../../components/vox/sections";
import { PUBLIC_FILES } from "../../lib/public-files";
import { ADMIN_ENGINE_OPTIONS, providerStatus, REALTIME_PROVIDERS } from "../../lib/realtime-provider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const params = (locale: string) => Promise.resolve({ locale });
const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

async function main() {
  // ── 1. The photo files ────────────────────────────────────────────────────
  const dir = path.join(ROOT, "public", "vox");
  const onDisk = readdirSync(dir).map((f) => `/vox/${f}`).sort();
  assert.deepEqual(onDisk, [...voxPhotoFiles()].sort(), "photos.ts = the files in public/vox");
  for (const f of onDisk) assert.ok(PUBLIC_FILES.has(f), `${f} is a declared public file`);
  for (const f of onDisk) {
    const file = path.join(ROOT, "public", f);
    const kb = statSync(file).size / 1024;
    assert.ok(kb < 150, `${f}: ${kb.toFixed(1)} KB < 150 KB`);
    const m = f.match(/^\/vox\/([a-z]+)-(\d+)\.(avif|webp|jpg)$/);
    assert.ok(m, `${f}: a neutral name-width.format`);
    const meta = await sharp(file).metadata();
    assert.equal(meta.width, Number(m![2]), `${f}: its width`);
    assert.equal(meta.format === "heif" ? "avif" : meta.format === "jpeg" ? "jpg" : meta.format, m![3], `${f}: its format`);
    const p = VOX_PHOTOS[m![1] as VoxPhotoName];
    if (Number(m![2]) === p.widths[p.widths.length - 1]) assert.deepEqual([meta.width, meta.height], [...p.size], `${f}: the declared size`);
  }

  // ── 2. The landing, fr and en ─────────────────────────────────────────────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    // VOX_MIC_TEST=on for this render (prod's value, scripts/lib/prod-switches.mjs): the mic card is on the home (C7).
    const savedMic = process.env.VOX_MIC_TEST;
    process.env.VOX_MIC_TEST = "on";
    let html: string;
    try {
      html = renderToStaticMarkup((await VoxRootLayout({ children: (await HomePage({ params: params(l) })) as ReactElement, params: params(l) })) as ReactElement);
    } finally {
      if (savedMic === undefined) delete process.env.VOX_MIC_TEST;
      else process.env.VOX_MIC_TEST = savedMic;
    }
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    const text = dec(main.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));

    // images (direction C, 14/12: the hero's hands-free photo, the grid's meeting card, the end band's walk)
    const imgs = [...main.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    assert.equal(imgs.length, 3, `${l}: three photos`);
    const alts = imgs.map((i) => dec(attr(i, "alt") ?? ""));
    assert.deepEqual(alts.sort(), [V.photos.handsfree, V.photos.meeting, V.photos.walking].sort(), `${l}: each photo's alt is the copy's`);
    for (const i of imgs) {
      assert.match(attr(i, "src") ?? "", /^\/vox\/[a-z]+-\d+\.jpg$/, `${l}: same-origin src`);
      assert.ok(Number(attr(i, "width")) > 0 && Number(attr(i, "height")) > 0, `${l}: width + height (no layout shift)`);
      assert.ok(attr(i, "sizes"), `${l}: sizes`);
    }
    const eager = imgs.filter((i) => attr(i, "loading") !== "lazy");
    assert.equal(eager.length, 1, `${l}: only the hero's photo is not lazy`);
    assert.match(eager[0], /src="\/vox\/handsfree-1280\.jpg"/);
    assert.match(eager[0], /fetchPriority="high"/);
    const sets = [...main.matchAll(/srcSet="([^"]*)"/g)].flatMap((m) => m[1].split(", ").map((x) => x.split(" ")[0]));
    for (const s of sets) assert.ok(voxPhotoFiles().includes(s), `${l}: ${s} exists`);
    assert.equal((main.match(/<source type="image\/avif"/g) ?? []).length, 3, `${l}: AVIF first`);
    assert.equal((main.match(/<source type="image\/webp"/g) ?? []).length, 3, `${l}: then WebP`);

    // J1's phone scene, steps and meeting left the landing (direction C) but
    // stay in the code behind the skin slot: their markup is checked as rendered alone.
    const j1 = renderToStaticMarkup(h("div", null, h(PhoneScene, { locale: l, fig: 1 }), h(HowSection, { locale: l, n: 1 }), h(MeetingSection, { locale: l, n: 2 })));
    // the phone scene
    const phone = j1.slice(j1.indexOf('data-vx-scene="phone"'), j1.indexOf("</figure>", j1.indexOf('data-vx-scene="phone"')));
    assert.deepEqual([...phone.matchAll(/data-vx-contact="([a-z]+)"/g)].map((m) => m[1]), [...PHONE_CONTACTS]);
    for (const [i, c] of PHONE_CONTACTS.entries()) {
      assert.ok(phone.includes(V.phone.agents[c]) && phone.includes(MOCK_NUMBERS[i]), `${l}: ${c} with its mock number`);
      assert.match(MOCK_NUMBERS[i], /^\+33 1 00 00 00 0\d$/);
    }
    const gather = phone.match(/<button[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
    assert.match(gather, /^<button type="button" class="vx-phone__b" disabled=""/, `${l}: "Réunir mes agents" is disabled`);
    assert.ok(dec(gather).includes(V.phone.gather) && dec(gather).includes(V.phone.soon), `${l}: it says it is coming`);
    assert.match(html, /data-vx-scene="hero"/);
    assert.match(j1, /<div class="vx-phone__f" dir="ltr">/, `${l}: the photo's geometry is physical`);

    // step 2's still result carries its "exemple" label, on the same line
    const esc = (s: string) => s.replace(/'/g, "&#x27;").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      j1,
      new RegExp(`<span class="vx-specimen-result"><span>${esc(V.how.test.result)}</span><small class="vx-specimen-result__note">${esc(V.how.test.example)}</small></span>`),
      `${l}: "${V.how.test.result}" sits with "${V.how.test.example}"`,
    );
    assert.equal(V.how.test.example, l === "fr" ? "exemple" : "example");
    // the hero (direction C): the text column first (h1, lede, three points, actions; no badge, 22/12), then the photo frame
    const heroB = main.slice(main.indexOf('class="vx-hero-c"'), main.indexOf('class="vx-models"'));
    const at = (s: string) => heroB.indexOf(s);
    assert.ok(
      at("vx-hero-c__badge") < 0 && at('id="vx-hero-title"') > 0 && at('id="vx-hero-title"') < at("vx-hero__lede") && at("vx-hero__lede") < at("vx-hero-c__points") && at("vx-hero-c__points") < at('class="vx-acts"') && at('class="vx-acts"') < at('class="vx-media"'),
      `${l}: hero order h1 → lede → points → actions → photo frame, no badge`,
    );

    // the meeting
    const meet = j1.slice(j1.indexOf('id="reunion"'));
    assert.ok(dec(meet).includes(`>${V.meeting.status}<`), `${l}: the meeting says "${V.meeting.status}"`);
    assert.equal((meet.match(/data-vx-speaker=/g) ?? []).length, 4, `${l}: four tiles`);
    assert.equal((meet.match(/<li class="vx-meet__tile"[^>]*data-vx-on=""/g) ?? []).length, 1, `${l}: one speaker on`);
    assert.ok(dec(meet).includes(`(${V.meeting.speaking})`), `${l}: the speaker is said, not only coloured`);

    // the engines line: what Tamara runs on = the SERVED engines only (VP's sentence)
    const sentence = l === "fr"
      ? "Tamara s'appuie sur des modèles vocaux temps réel de dernière génération : OpenAI Realtime et Grok Voice."
      : "Tamara runs on the latest generation of real-time voice models: OpenAI Realtime and Grok Voice.";
    assert.ok(text.includes(sentence), `${l}: the VP's engine sentence`);
    assert.ok(text.includes(dec(V.promise.models.replace("{engines}", voxEngineList(l)))), `${l}: built from voxEngineList`);
    assert.doesNotMatch(text, /Gemini/, `${l}: an experimental engine is never named`);
    for (const n of voxEngineNames()) assert.equal(text.split(n).length - 1, 1, `${l}: ${n} named once`);
    assert.doesNotMatch(V.promise.models.replace("{engines}", ""), /\d/, `${l}: no version number in the sentence`);

    // J3 renders nothing; no other channel named
    assert.doesNotMatch(main, /<input|<audio|<canvas|vx-hero__side/, `${l}: no J3 block`);
    assert.doesNotMatch(text, /Écouter un appel|Appelez la démonstration|Listen to a call|Call the demo/i, `${l}: no J3 copy`);
    assert.doesNotMatch(html, /whatsapp/i, `${l}: no WhatsApp`);

    // J2 hooks
    assert.deepEqual([...new Set([...main.matchAll(/data-vx-scene="([a-z]+)"/g)].map((m) => m[1]))].sort(), ["handsfree", "hero", "walking"]);
    assert.equal((main.match(/data-vx-line="\d"/g) ?? []).length, 3, `${l}: the h1's three lines`);
    assert.equal((main.match(/data-vx-bars=""/g) ?? []).length, 2, `${l}: the voice bars (the hero's agent, the microphone card)`);
    assert.ok((j1.match(/data-vx-bars=""/g) ?? []).length >= 6, `${l}: J1's voice bars`);
  }

  // ── 3. The engine list follows the catalogue's option statuses ───────────
  // Every provider has at least one option, hence a status (a new engine must declare one).
  for (const p of REALTIME_PROVIDERS) assert.ok(providerStatus(p), `${p}: has an option and a status`);
  assert.deepEqual(
    REALTIME_PROVIDERS.map((p) => [p, providerStatus(p)]),
    [["openai", "default"], ["gemini", "experimental"], ["xai", "available"]],
    "openai default, xai available, gemini experimental",
  );
  assert.equal(providerStatus("gemini", [{ realtimeProvider: "gemini", status: "experimental" }, { realtimeProvider: "gemini", status: "available" }]), "available", "the best status wins");
  assert.equal(providerStatus("xai", []), undefined, "no option → no status");
  assert.deepEqual(voxEngineNames(), ["OpenAI Realtime", "Grok Voice"]);
  // Mutation: Gemini available → named (catalogue order, "A, B et C"); forced experimental → gone.
  const withGemini = ADMIN_ENGINE_OPTIONS.map((o) => (o.realtimeProvider === "gemini" ? { ...o, status: "available" as const } : o));
  assert.equal(voxEngineList("fr", withGemini), "OpenAI Realtime, Gemini Live et Grok Voice");
  assert.equal(voxEngineList("en", withGemini), "OpenAI Realtime, Gemini Live, and Grok Voice");
  const forced = withGemini.map((o) => (o.realtimeProvider === "gemini" ? { ...o, status: "experimental" as const } : o));
  assert.equal(voxEngineList("fr", forced), "OpenAI Realtime et Grok Voice");
  const heroToday = renderToStaticMarkup(h(Hero, { locale: "fr", pricing: null }));
  assert.doesNotMatch(heroToday, /Gemini/, "the real statuses: Gemini absent");
  // What Tamara RUNS ON, never a choice: no choice words in or around the sentence.
  const CHOICE = /au choix|choisissez|choisir|selon votre choix|choose|your choice|of your choosing|pick/i;
  for (const l of VOX_LOCALES) {
    const s = VOX_MESSAGES[l].Vox.promise.models;
    assert.doesNotMatch(s, CHOICE, `${l}: the engine sentence offers no choice`);
    const models = renderToStaticMarkup(h(Hero, { locale: l, pricing: null })).match(/<p class="vx-models">([^<]*)<\/p>/)?.[1] ?? "";
    assert.ok(models.length > 20, `${l}: the line is rendered`);
    assert.doesNotMatch(dec(models), CHOICE, `${l}: rendered without a choice word`);
  }
  assert.match("Choisissez votre moteur : OpenAI Realtime", CHOICE, "choice-word mutant caught");

  // ── 3b. The phone screen at phone-width pages (captured 390: the action was clipped) ──
  {
    const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
    const base = Number(css.match(/\.vx-phone__in \{[^}]*padding: ([\d.]+)cqw/)?.[1]);
    const block = css.match(/@container \(max-width: 10rem\) \{([\s\S]*?)\n  \}/)?.[1] ?? "";
    const tight = Number(block.match(/\.vx-phone__in \{\s*padding-block-start: ([\d.]+)cqw;/)?.[1]);
    assert.ok(base > 0 && tight > 0 && tight < base, `small screen: top padding ${tight}cqw < ${base}cqw`);
    for (const sel of [".vx-phone__list", ".vx-phone__c", ".vx-phone__b"]) assert.ok(block.includes(`${sel} {`), `small screen tightens ${sel}`);
    assert.doesNotMatch(block, /font-size/, "the 12 px floor is untouched (no type change)");
  }

  // ── 4. The J3 seam renders what it is given ───────────────────────────────
  const seam = renderToStaticMarkup(h(Hero, { locale: "fr", pricing: null, extras: { tryField: h("p", { id: "try" }), listen: h("p", { id: "listen" }), demo: h("p", { id: "demo" }) } }));
  for (const id of ["try", "listen", "demo"]) assert.ok(seam.includes(`<p id="${id}"></p>`), `seam ${id}`);
  assert.match(seam, /vx-hero__side/);

  console.log("vox-landing-f4: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
