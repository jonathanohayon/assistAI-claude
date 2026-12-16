// VP's PURE-MOVE rule: reception's colours stay EXACT. The three admin lines whose colour the described notes carry
// (VoiceAdminFields' Grok + Hebrew warning, VoiceSamplesAdmin's missing-key line and failed-sample lines) are drawn
// on the module mount with the tone the kit sets; that tone's token, as reception's theme sets it, must COMPUTE to
// today's hex (read from today's source, not typed here), and its emphasis (bold or not) must match too.
//   1. today's hex + weight per line, read from VoiceAdminFields.tsx's lines (frozen since its deletion; sensor: each found);
//   2. the kit's descriptors for those lines (mocked fetch / fixtures): their tone + role;
//   3. the module's class for that tone → its token → reception's theme value (var() chains resolved) = today's hex;
//      vox maps the same tokens onto --vx-* (defined in vox.css);
//   4. presence: a planted wrong value in a copy of the theme → RED naming the line.
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-reception-tones.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NOTE_TONE_TOKEN } from "../../components/voice-module/dev-fields/DescribedFields";
import type { AdminField, AdminFieldSet } from "../../components/voice-module/types";
import { createReceptionAdminKit } from "../../components/bricks/voice/reception-admin-fields";
import { CLIENT_DEFAULT_VOICE, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { __resetSamples } from "../../components/bricks/voice/voice-samples-store";
import { DEFAULT_VOICE } from "../../lib/voice/contract";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = JSON.parse(read("messages/fr.json"));
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

// ── 1. Today's colour + weight per line, from VoiceAdminFields.tsx ─────────────────────────────────────────────
// VoiceAdminFields.tsx was deleted by the voice-module follow-up PR: its three lines are FROZEN here verbatim, as
// `git show f9027f72:components/bricks/voice/VoiceAdminFields.tsx` draws them (the same anchors read them).
const src = [
  `<p role="note" className="text-xs font-semibold text-[#b45309]">\n          {tE("xaiHebrewWarning")}`,
  `<p role="note" className="mt-1 text-xs font-semibold text-[#92400e]">\n              {tP.rich("samplesMissingKey"`,
  `<ul className="mt-2 space-y-1 text-xs text-[#b91c1c]" role="status">`,
].join("\n");
function todayOf(anchor: RegExp, what: string): { hex: string; bold: boolean } {
  const m = anchor.exec(src);
  assert.ok(m, `sensor: today's ${what} found in VoiceAdminFields.tsx`);
  const cls = m![1];
  const hex = /text-\[(#[0-9a-fA-F]{6})\]/.exec(cls)?.[1];
  assert.ok(hex, `sensor: today's ${what} has a hex colour (${cls})`);
  return { hex: hex!.toLowerCase(), bold: /\bfont-semibold\b/.test(cls) };
}
const TODAY = {
  "xai-hebrew": todayOf(/<p role="note" className="([^"]+)">\s*\{tE\("xaiHebrewWarning"\)\}/, "Grok + Hebrew warning"),
  missingKey: todayOf(/<p role="note" className="([^"]+)">\s*\{tP\.rich\("samplesMissingKey"/, "missing-key line"),
  failed: todayOf(/<ul className="([^"]+)" role="status">/, "failed-sample list"),
};
assert.deepEqual(
  Object.fromEntries(Object.entries(TODAY).map(([k, v]) => [k, v.hex])),
  { "xai-hebrew": "#b45309", missingKey: "#92400e", failed: "#b91c1c" },
  "sensor: the three hexes as today's source draws them",
);

// ── 3. Theme values, var() chains resolved ──────────────────────────────────────────────────────────────────────
function tokens(css: string): Map<string, string> {
  return new Map([...css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\/\*[\s\S]*?\*\//g, "").trim()]));
}
function computed(map: Map<string, string>, token: string, depth = 0): string | undefined {
  const v = map.get(token);
  if (v === undefined || depth > 8) return undefined;
  const ref = /^var\(\s*(--[a-z0-9-]+)\s*\)$/.exec(v);
  return ref ? computed(map, ref[1], depth + 1) : v.toLowerCase();
}
const RECEPTION_CSS = read("components/bricks/voice/voice-module-theme.reception.css");
const VOX = new Map([...tokens(read("app/vox-site/vox.css")), ...tokens(read("app/vox-site/voice-module-theme.vox.css"))]);
/** The tone's emphasis, as DescribedFields draws it. */
const BOLD: Record<keyof typeof NOTE_TONE_TOKEN, boolean> = { muted: false, warning: true, warningStrong: true, danger: false };
const described = read("components/voice-module/dev-fields/DescribedFields.tsx");
for (const [tone, token] of Object.entries(NOTE_TONE_TOKEN) as [keyof typeof NOTE_TONE_TOKEN, string][]) {
  const line = new RegExp(`\\b${tone}: "([^"]*)"`).exec(described.slice(described.indexOf("const NOTE_TONE = {")))?.[1] ?? "";
  assert.ok(line.includes(`var(${token})`), `the module's ${tone} class reads ${token} (${line})`);
  assert.equal(/\bfont-semibold\b/.test(line), BOLD[tone], `the module's ${tone} weight`);
}

async function main() {
  console.log("voice module × reception: the described notes' colours = today's, exactly");
  // ── 2. The kit's lines and their tones ────────────────────────────────────────────────────────────────────────
  __resetSamples();
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status });
    if (url === "/api/voice/samples") return json(200, { samples: [], admin: { engines: { xai: { keySet: false, env: "MOCK_XAI_KEY" }, gemini: { keySet: true, env: "MOCK_G", total: 2 } } } });
    if (url.startsWith("/api/admin/voice-samples/generate") && init?.method === "POST")
      return json(200, { generated: 0, failed: [{ voiceId: "voice-201", label: "Mock", style: "warm", language: "fr", error: "mock failure" }], remaining: 2 });
    return json(404, {});
  }) as typeof fetch;
  const grokHe = { ...CLIENT_DEFAULT_VOICE, ...DEFAULT_VOICE, engine: "xai", voiceId: "liat" } as unknown as ClientVoice;
  const kit = createReceptionAdminKit({ locale: "fr", messages, asUserId: "u1", primaryLanguage: "he", opened: grokHe, fetchFn, loadCatalog: () => () => {} });
  await settle();
  await kit.action("samples.gemini"); // a stuck run: one failed line
  const set: AdminFieldSet = kit.fields(grokHe);
  kit.dispose();
  const all: AdminField[] = [...set.fields, ...(set.tail ?? [])];
  const note = (pred: (f: Extract<AdminField, { type: "note" }>) => boolean, what: string) => {
    const f = all.find((x): x is Extract<AdminField, { type: "note" }> => x.type === "note" && pred(x));
    assert.ok(f, `sensor: the kit drew the ${what}`);
    return f!;
  };
  const lines = {
    "xai-hebrew": note((f) => f.id === "xai-hebrew", "Grok + Hebrew warning"),
    missingKey: note((f) => f.id === "samples.xai.missingKey", "missing-key line"),
    failed: note((f) => f.id.startsWith("samples.gemini.failed."), "failed-sample line"),
  };
  assert.equal(lines["xai-hebrew"].role, "note");
  assert.equal(lines.missingKey.role, "note");
  assert.equal(lines.failed.role, "status");

  const check = (css: string) => {
    const map = tokens(css);
    const bad: string[] = [];
    for (const [k, f] of Object.entries(lines) as [keyof typeof TODAY, Extract<AdminField, { type: "note" }>][]) {
      const tone = f.tone ?? "muted";
      const value = computed(map, NOTE_TONE_TOKEN[tone]);
      if (value !== TODAY[k].hex) bad.push(`${k}: tone ${tone} → ${NOTE_TONE_TOKEN[tone]} = ${value} vs today ${TODAY[k].hex}`);
      if (BOLD[tone] !== TODAY[k].bold) bad.push(`${k}: bold ${BOLD[tone]} vs today ${TODAY[k].bold}`);
    }
    return bad;
  };
  assert.deepEqual(check(RECEPTION_CSS), [], "reception computes today's exact hex and weight for each line");
  for (const [k, f] of Object.entries(lines)) console.log(`  ✓ ${k}: tone ${f.tone} → ${NOTE_TONE_TOKEN[f.tone ?? "muted"]} = ${TODAY[k as keyof typeof TODAY].hex}${TODAY[k as keyof typeof TODAY].bold ? " bold" : ""} (today's)`);

  // Vox maps the same tokens onto its own (defined) --vx-* tokens.
  for (const t of Object.values(NOTE_TONE_TOKEN)) {
    const v = computed(VOX, t);
    assert.ok(v && !v.startsWith("var("), `vox: ${t} resolves (${v})`);
  }
  console.log("  ✓ vox: every tone token resolves through its --vx-* tokens");

  // ── 4. Presence: a planted wrong value → RED, naming the line ────────────────────────────────────────────────
  const planted = RECEPTION_CSS.replace(/(--vm-warning-strong-text\s*:\s*)#92400e/, "$1#b45309");
  assert.notEqual(planted, RECEPTION_CSS, "the plant applies");
  assert.ok(check(planted).some((m) => m.startsWith("missingKey:")), "RED: the missing-key line on the wrong amber is named");
  const planted2 = RECEPTION_CSS.replace(/(--vm-status-danger-text\s*:\s*)#b91c1c/, "$1#991b1b");
  assert.ok(check(planted2).some((m) => m.startsWith("failed:")), "RED: the failed lines on the wrong red are named");
  console.log("  ✓ presence: a planted wrong amber / red → RED, naming the line");
  console.log("\nvoice-module-reception-tones: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
