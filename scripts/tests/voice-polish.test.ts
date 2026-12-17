// Voice brick polish (Jonathan's three asks + the Live Test honesty check). Since the voice module (follow-up PR,
// VoiceBrick / VoiceAdminFields deleted) the pins read the module (components/voice-module/), its reception mount
// (ReceptionVoiceModule) and reception's admin kit (reception-admin-fields.ts); the rendered order is
// scripts/tests/voice-module-{reception,outbound,wow}-order.test.ts.
// Mock data only.  Run with:  npx tsx scripts/tests/voice-polish.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const cards = read("components/voice-module/VoiceCards.tsx");
const mount = read("components/bricks/voice/ReceptionVoiceModule.tsx");
const kit = read("components/bricks/voice/reception-admin-fields.ts");
const adminChunk = read("components/voice-module/dev-fields/AdminFields.tsx");
const devFields = read("components/voice-module/dev-fields/DevFields.tsx");
const inbound = read("app/[locale]/dashboard/config-form.tsx");
const outbound = read("app/[locale]/dashboard/campaigns/agents/agent-editor.tsx");
const workspace = read("app/[locale]/dashboard/campaigns/agents/agents-workspace.tsx");

// 1. No "Try it" anywhere; Listen stays (only with a sample); a quiet link to the Live Test where it isn't beside the brick.
for (const [f, src] of [["VoiceCards", cards], ["ReceptionVoiceModule", mount], ["config-form", inbound], ["agent-editor", outbound]] as const)
  assert.doesNotMatch(src, /testAction|tryIt/, `${f}: no Try it`);
for (const l of ["fr", "en", "he"]) {
  const vb = JSON.parse(read(`messages/${l}.json`)).VoiceBrick;
  assert.equal(vb.tryIt, undefined, `${l}: tryIt copy removed`);
  assert.ok(vb.liveTestLink && vb.listen, `${l}: link + listen copy`);
}
// Q2a: the toggle is drawn by listenToggle(...) (play becomes stop), still only for a card with a sample.
assert.match(cards, /\{v\.sampleUrl && \(\s*(?:<button|listenToggle\()/, "Listen only with a sample");
// Inbound: the voice tile is the voice module, with its OWN test card; the page column is not rendered then
// (liveTestColumn), so no link to it either.
assert.doesNotMatch(inbound, /liveTestLink/, "inbound: no link (the module's test card is on the tile)");
assert.match(inbound, /liveTestColumn\(section, activeTile\)/, "inbound: the page column yields to the voice tile");
// Outbound: the same (the voice module with its own test card, saved agents only); the Live Test yields to the voice tile.
assert.doesNotMatch(outbound, /liveTestLink/, "outbound: no link (the module's test card is on the tile)");
assert.match(outbound, /surface=\{outboundAgentSurface\(draft\.id\)\}/, "outbound: the card for a saved agent");
assert.match(outbound, /activeTile !== "voice" && \(\s*<div id="agent-live-test"/, "outbound: the Live Test yields to the voice tile");

// 2. Live Test honesty: it runs on the SAVED config, so it says so while there are unsaved changes — on both screens.
assert.match(inbound, /<LiveTestPanelLK dirty=\{dirty\}/);
// The voice tile's test card: the same « save first » line (ReceptionVoiceModule, rendered in
// scripts/tests/voice-module-reception-mount.test.ts).
// The voice tile: VOICE-only dirtiness (the save's voicePatch), never the form's general flag.
assert.match(inbound, /<ReceptionVoiceModule[\s\S]*?\bvoiceDirty=\{receptionVoiceDirty\(voiceBase, voice\)\}[\s\S]*?\/>/);
assert.doesNotMatch(inbound.slice(inbound.indexOf("<ReceptionVoiceModule"), inbound.indexOf("/>", inbound.indexOf("<ReceptionVoiceModule"))), /\bdirty=\{dirty\}/);
// Q1 / #765: the line is the module's test card's own, fed as DATA: reception's voice tile tests the DRAFT when
// dirty (the token body carries the profile), so testUsesDraft true, the same sentence as vox. A saved outbound
// agent (agentId) tests the SAVED agent: the editor's dirty + testUsesDraft false → the card's « save first » line
// (it replaced the site's own data-reception-save-first <p>: no site JSX around the module).
assert.match(read("components/bricks/voice/ReceptionVoiceModule.tsx"), /<VoiceModule[\s\S]*?\bdirty: agentId \? dirty : voiceDirty, testUsesDraft: !agentId\b[\s\S]*?\/>/);
assert.doesNotMatch(read("components/bricks/voice/ReceptionVoiceModule.tsx"), /data-reception-save-first/);
assert.match(outbound, /<LiveTestPanelLK dirty=\{dirty\}/);
assert.match(outbound, /<ReceptionVoiceModule[\s\S]*?\bdirty=\{dirty\}[\s\S]*?\/>/, "outbound: the voice tile's card says it too");
assert.doesNotMatch(outbound, /dirty=\{false\}/);
assert.match(workspace, /setSavedKey\(\(n\) => n \+ 1\);\s*setDirty\(false\);/, "saved → clean");
for (const l of ["fr", "en", "he"]) assert.ok(JSON.parse(read(`messages/${l}.json`)).LiveTest.saveFirst, `${l}: save-first line`);

// 3. Developer settings order (admin): engine + engine settings, then the call limits, then the samples LAST
//    (rendered: scripts/tests/voice-module-reception-order.test.ts, « Réglages développeur » in today's order).
{
  // The module: the admin block, then `middle` (our limits + speed), then the described tail (the samples).
  const a = adminChunk.lastIndexOf("<DescribedFields"), b = adminChunk.indexOf("{middle}"), c = adminChunk.indexOf('data-vm-dev="admin-tail"');
  assert.ok(a > 0 && adminChunk.indexOf("<DescribedFields") < b && b < c, `order engine(${a}) < limits(${b}) < samples(${c})`);
  assert.match(devFields, /middle=\{middle\}/, "the limits are the admin chunk's middle");
  // The kit: the samples only in the tail; the engine select first, then its settings.
  assert.match(kit, /return \{ fields: out, tail: sampleRows\(voice\) \};/, "samples are no longer at the top of the engine block");
  assert.ok(kit.indexOf('id: "engine"') > 0 && kit.indexOf('id: "engine"') < kit.indexOf("voiceOverride"), "engine first, then its settings");
  assert.match(adminChunk, /data-vm-dev="admin-tail"[\s\S]*?<AdminBadge label=\{s\.admin\}/, "samples keep the ADMIN badge");
  // The admin parts stay lazy (supplier names never in a tenant bundle): the kit only through import().
  assert.match(mount, /await import\("\.\/reception-admin-fields"\)/);
  assert.doesNotMatch(mount, /^import \{[^}]*\} from "\.\/reception-admin-fields"/m);
  assert.match(devFields, /lazy\(\(\) => import\("\.\/AdminFields"\)/);
}

// 4. Gender colours: tints + words, AA contrast, never a pink→cyan gradient.
{
  const tones = cards.slice(cards.indexOf("const GENDER_TONE"), cards.indexOf("} as const;", cards.indexOf("const GENDER_TONE")));
  assert.ok(tones.length > 50, "sensor: GENDER_TONE found");
  assert.doesNotMatch(tones, /from-|to-|gradient/, "no gradient between the gender colours");
  // Each card's tint follows its gender (the adapter's gender: by slug in the list, #666; the server's in choice mode).
  assert.match(read("components/voice-module-adapters/reception.ts"), /gender: genderOf\(slug\) === "m" \? "male" : "female"/);
  assert.match(cards, /const tone = GENDER_TONE\[v\.gender\];/);
  // The gender words stay on every card (never colour alone): the second line, for both lists.
  assert.match(cards, /<span className=\{`block truncate text-xs font-medium \$\{tone\.text\}`\}>\{sub\}<\/span>/);
  assert.match(cards, /const sub = genderWord\(v\.gender\);/);
  // Reception's tints (its theme): the colours below are the ones checked for contrast.
  const theme = read("components/bricks/voice/voice-module-theme.reception.css");
  for (const [k, v] of [["--vm-female-text", "#9d174d"], ["--vm-female-bg", "#fdf2f8"], ["--vm-male-text", "#155e75"], ["--vm-male-bg", "#ecfeff"], ["--vm-text", "#18181b"], ["--vm-female-chip", "#be185d"], ["--vm-male-chip", "#0e7490"], ["--vm-segment-bg", "#f1f5f9"]] as const)
    assert.match(theme, new RegExp(`${k}: ${v};`), `reception theme: ${k} = ${v}`);
  assert.doesNotMatch(theme, /gradient/, "no gradient in reception's theme");
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  for (const [fg, bg, what] of [
    ["#9d174d", "#fdf2f8", "feminine gender line on its tint"],
    ["#155e75", "#ecfeff", "masculine gender line on its tint"],
    ["#18181b", "#fdf2f8", "name on feminine tint"],
    ["#18181b", "#ecfeff", "name on masculine tint"],
    ["#be185d", "#ffffff", "Féminine chip (selected, white)"],
    ["#0e7490", "#ffffff", "Masculine chip (selected, white)"],
    ["#be185d", "#f1f5f9", "Féminine chip (rest)"],
    ["#0e7490", "#f1f5f9", "Masculine chip (rest)"],
  ] as const)
    assert.ok(ratio(fg, bg) >= 4.5, `${what}: ${ratio(fg, bg).toFixed(2)} < 4.5`);
}

console.log("ALL VOICE-POLISH TESTS PASSED");
