// The DESCRIBED admin fields (VP 16/12): reception's admin engine block as descriptors the voice module draws.
//   (1) the closed union: exactly five types (compile-time), the module draws those five and NEVER an unknown one
//       (skipped + reported);
//   (2) reception's kit (components/bricks/voice/reception-admin-fields.ts): each adminField edit → the SAME patch
//       VoiceAdminFields handed onPatch → the next ClientVoice and the form's voicePatch byte-identical; the samples
//       « generate » → the SAME request loop (mocked fetch) and the same states / sentences as VoiceSamplesAdmin;
//   (3) no supplier word (scripts/tenant-bundle-match.mjs SUPPLIERS) in components/voice-module/** or in
//       components/voice-module-adapters/reception.ts (planted presence reported); the kit is reached only through
//       a dynamic import();
//   (4) adminEngine OFF → the loader is never called (spy): a non-admin reception and vox; ON → called once.
// Mock data only (example.com). Run with:  npx tsx scripts/tests/voice-module-admin-described.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";

import { ADMIN_FIELD_TYPES, DescribedFields, drawableAdminFields, safeHref } from "../../components/voice-module/dev-fields/DescribedFields";
import { startAdminLoad, type AdminLoadState } from "../../components/voice-module/dev-fields/AdminFields";
import { describedShown } from "../../components/voice-module/dev-fields/DevFields";
import type { AdminField, AdminFieldSet, AdminFieldType, VoiceModuleCapabilities, VoiceModuleEdit } from "../../components/voice-module/types";
import { receptionCapabilities, receptionDraft } from "../../components/voice-module-adapters/reception";
import { voxCapabilities, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { createReceptionAdminKit } from "../../components/bricks/voice/reception-admin-fields";
import { RECEPTION_OPTION_MATCH } from "../../components/bricks/voice/reception-engine-costs";
import { engineOptionPatch } from "../../components/bricks/voice/voice-admin";
import { generateAllSamples } from "../../components/bricks/voice/generate-samples";
import { getSamples, loadSamples, __resetSamples } from "../../components/bricks/voice/voice-samples-store";
import { sampleEngineOf } from "../../components/bricks/voice/sample-engines";
import { CLIENT_DEFAULT_VOICE, mergeClientVoice, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { voicePatch } from "../../components/bricks/voice/voice-ui";
import { draftFromView } from "../../components/vox/voice-style-draft";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { tenantVoiceProfile, toBrowserView } from "../../lib/voice/connector-voice-view";
import { REPO_ROOT, scanSources } from "./helpers/source-scan";

(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

const read = (p: string) => readFileSync(join(REPO_ROOT, p), "utf8");
const FR = JSON.parse(read("messages/fr.json")) as Record<string, unknown>;
const P = FR.AdminVoiceProfile as Record<string, string>;

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

// ── (1) the closed union, at compile time: exactly these five type names, both ways ─────────────────────────────
type Five = "select" | "text" | "toggle" | "action" | "note";
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const exactlyFive: Same<AdminFieldType, Five> = true;
// @ts-expect-error a sixth type is not an AdminField (the union is closed)
const sixth: AdminField = { type: "html", id: "x", html: "<b>x</b>" };
void sixth;

/** The admin's full voice (the kit reads the engine and every advanced field). */
const ADMIN_VOICE = { ...CLIENT_DEFAULT_VOICE, ...DEFAULT_VOICE, voiceId: "liat" } as unknown as ClientVoice;
const COST = { usdPerMinute: 0.05, source: "code", kind: "published" };

interface Req {
  url: string;
  method: string;
}
function mockFetch(opts: { gptLive?: unknown; engines?: Record<string, unknown>; samples?: () => unknown[]; generate?: () => { status: number; body: unknown } } = {}) {
  const log: Req[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    log.push({ url, method: init?.method ?? "GET" });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url === "/api/admin/product-catalogue")
      return json(200, { engineOptions: { reception: { options: Object.values(RECEPTION_OPTION_MATCH).map((m) => ({ ...m, cost: COST })) } } });
    if (url.startsWith("/api/admin/users/")) return json(200, { gptLive: opts.gptLive ?? null });
    if (url === "/api/voice/samples") return json(200, { samples: opts.samples?.() ?? [], admin: { engines: opts.engines ?? {} } });
    if (url.startsWith("/api/admin/voice-samples/generate")) {
      const g = opts.generate?.() ?? { status: 200, body: { generated: 0, failed: [], remaining: 0 } };
      return json(g.status, g.body);
    }
    return json(404, {});
  }) as typeof fetch;
  return { fn, log };
}
const kitOf = (fetchFn: typeof fetch, over: Partial<Parameters<typeof createReceptionAdminKit>[0]> = {}) =>
  createReceptionAdminKit({
    locale: "fr",
    messages: FR,
    asUserId: "u1",
    primaryLanguage: "fr",
    opened: ADMIN_VOICE,
    fetchFn,
    loadCatalog: (on) => {
      on({ models: [{ id: "mock-model-a", provider: "openai", live: true }, { id: "mock-model-g", provider: "gemini", live: true }] as never, voicesByProvider: {}, source: "fallback" });
      return () => {};
    },
    ...over,
  });
const byId = (set: AdminFieldSet, id: string) => [...set.fields, ...(set.tail ?? [])].find((f) => f.id === id);

async function main() {
  console.log("voice module × described admin fields");

  await test("(1) the union is exactly five types; the module draws them, an unknown type is skipped and reported", () => {
    assert.equal(exactlyFive, true);
    assert.deepEqual([...ADMIN_FIELD_TYPES].sort(), ["action", "note", "select", "text", "toggle"]);
    const set: AdminFieldSet = {
      fields: [
        { type: "select", id: "s", label: "S-LABEL", value: "b", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], hint: "S-HINT" },
        { type: "text", id: "t", label: "T-LABEL", value: "tv", maxLength: 40 },
        { type: "toggle", id: "g", label: "G-LABEL", value: true },
        { type: "action", id: "a", label: "RUN", status: { kind: "busy", text: "A-STATUS" } },
        { type: "note", id: "n", text: "N-TEXT" },
        { type: "html", id: "evil", html: "<script>x</script>" } as unknown as AdminField,
      ],
    };
    const reported: string[] = [];
    assert.deepEqual(drawableAdminFields(set, (m) => reported.push(m)).map((f) => f.id), ["s", "t", "g", "a", "n"]);
    assert.equal(reported.length, 1, "the unknown type is reported");
    assert.match(reported[0], /"html".*"evil"/);
    const warn = console.warn;
    const warned: string[] = [];
    console.warn = (m: string) => void warned.push(m);
    const html = renderToStaticMarkup(createElement(DescribedFields, { set, value: receptionDraft(ADMIN_VOICE), onChange: () => {} }));
    console.warn = warn;
    assert.equal(warned.length, 1, "reported in development while rendering");
    for (const id of ["s", "t", "g", "a"]) assert.match(html, new RegExp(`data-vm-admin-field="${id}"`), `${id} drawn`);
    assert.match(html, /data-vm-admin-note="n"[^>]*>N-TEXT</);
    assert.match(html, /<select[^>]*>[\s\S]*<option value="b" selected="">B<\/option>/, "select: its value");
    assert.match(html, /maxLength="40"/, "text: the site's limit");
    assert.match(html, /role="switch" aria-checked="true"/, "toggle: the module Switch");
    assert.match(html, /disabled=""[^>]*aria-busy="true"[^>]*>RUN</, "action busy: disabled");
    assert.doesNotMatch(html, /evil|script/, "the unknown type is never rendered");
  });

  await test("(1) note link: a same-origin path only (absolute / javascript: / protocol-relative refused); live; action clickability", () => {
    assert.equal(safeHref("/admin/users/u1#gpt-live"), "/admin/users/u1#gpt-live");
    for (const bad of ["https://example.com/x", "http://example.com", "javascript:alert(1)", "JavaScript:alert(1)", "//example.com/x", "/\\example.com", "mailto:a@example.com", "x/y", "", 42])
      assert.equal(safeHref(bad), null, `refused: ${String(bad)}`);
    const draw = (fields: AdminField[]) => {
      const warn = console.warn;
      console.warn = () => {};
      try {
        return renderToStaticMarkup(createElement(DescribedFields, { set: { fields }, value: receptionDraft(ADMIN_VOICE), onChange: () => {} }));
      } finally {
        console.warn = warn;
      }
    };
    const ok = draw([{ type: "note", id: "n", text: "Before ", link: { href: "/admin/users/u1/finance", label: "Finance" }, after: ".", live: "polite" }]);
    assert.match(ok, /<p data-vm-admin-note="n" aria-live="polite"[^>]*>Before <a href="\/admin\/users\/u1\/finance"[^>]*>Finance<\/a>.<\/p>/, "text, link, after; announced");
    for (const href of ["https://example.com/x", "javascript:alert(1)", "//example.com/x"]) {
      const bad = draw([{ type: "note", id: "n", text: "T", link: { href, label: "L" } }]);
      assert.doesNotMatch(bad, /<a |example\.com|javascript/, `${href}: no link drawn`);
      assert.match(bad, />T</, "the text still shows");
    }
    assert.doesNotMatch(draw([{ type: "note", id: "n", text: "T" }]), /aria-live/, "not announced unless asked");
    const btn = (status: Extract<AdminField, { type: "action" }>["status"], disabled?: boolean) =>
      /<button[^>]*disabled=""/.test(draw([{ type: "action", id: "a", label: "Run", status, ...(disabled !== undefined ? { disabled } : {}) }]));
    assert.equal(btn({ kind: "idle" }), false, "idle: clickable");
    assert.equal(btn({ kind: "busy" }), true, "busy: disabled");
    assert.equal(btn({ kind: "done" }), false, "done: the status only, still clickable");
    assert.equal(btn({ kind: "error" }), false, "error: clickable");
    assert.equal(btn({ kind: "done" }, true), true, "the site's own disabled");
    assert.match(draw([{ type: "action", id: "a", label: "Run", status: { kind: "idle", text: "S", live: "polite" } }]), /aria-live="polite"[^>]*>S</, "status announced");
  });

  await test("(4) adminEngine OFF → the loader is never called (non-admin reception, vox); ON → called once", async () => {
    let calls = 0;
    const spy = async (): Promise<AdminFieldSet> => {
      calls++;
      return { fields: [] };
    };
    const parsed = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine: "openai" });
    assert.ok(parsed.ok);
    const view = toBrowserView({ profile: tenantVoiceProfile(parsed.value), engine: "openai", model: "mock-model-1", ifMatch: "0000000000000001", display: { controls: [], languages: [] } });
    const vox: VoiceStyleState = { view, draft: draftFromView(view, "liat"), status: null };
    const offCases: Array<[string, VoiceModuleCapabilities]> = [
      ["reception tenant", receptionCapabilities({ isAdmin: false, developerMode: false })],
      ["reception tenant in developer mode", receptionCapabilities({ isAdmin: false, developerMode: true })],
      ["vox owner", voxCapabilities(vox, { admin: false, micTest: false })],
      ["vox admin", voxCapabilities(vox, { admin: true, micTest: false })],
    ];
    const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
    const { prerenderToNodeStream } = await import("react-dom/static");
    // Q3 (VP item 9): the admin chunk mounts on the developer disclosure's first open; a server render cannot click,
    // so DisclosurePrimed mounts it (closed): OFF must still draw nothing, ON must draw (the presence below).
    const { DisclosurePrimed } = await import("../../components/voice-module/Disclosure");
    const primed = (el: ReturnType<typeof createElement>) => createElement(DisclosurePrimed.Provider, { value: true }, el);
    for (const [who, caps] of offCases) {
      assert.equal(caps.adminEngine, false, `${who}: adminEngine off`);
      assert.equal(describedShown(caps, { loadAdminFields: spy }), false, `${who}: the described block is not shown`);
      const st: AdminLoadState[] = [];
      assert.equal(startAdminLoad({ described: describedShown(caps, { loadAdminFields: spy }), load: spy, called: { current: false }, report: (s) => st.push(s) }), false);
      const { prelude } = await prerenderToNodeStream(
        primed(createElement(VoiceModule, { locale: "fr", capabilities: caps, voices: [], value: receptionDraft(ADMIN_VOICE), onChange: () => {}, loadAdminFields: spy })),
      );
      let html = "";
      for await (const c of prelude) html += c.toString();
      assert.doesNotMatch(html, /data-vm-admin-described|data-vm-admin-loading/, `${who}: nothing described in the DOM`);
    }
    await settle();
    assert.equal(calls, 0, "OFF: the loader was never called");
    // Presence: ON (an admin) → called exactly once, its result reported; a second start on the same mount → not again.
    const admin = receptionCapabilities({ isAdmin: true, developerMode: false });
    assert.equal(admin.adminEngine, true);
    const called = { current: false };
    const st: AdminLoadState[] = [];
    assert.equal(startAdminLoad({ described: describedShown(admin, { loadAdminFields: spy }), load: spy, called, report: (s) => st.push(s) }), true);
    assert.equal(startAdminLoad({ described: true, load: spy, called, report: (s) => st.push(s) }), false, "once per mount");
    await settle();
    assert.equal(calls, 1, "ON: called once");
    assert.deepEqual(st.map((s) => s.status), ["loading", "loaded"]);
    // A failing loader → the module's error line.
    const st2: AdminLoadState[] = [];
    startAdminLoad({ described: true, load: () => Promise.reject(new Error("down")), called: { current: false }, report: (s) => st2.push(s) });
    await settle();
    assert.deepEqual(st2.map((s) => s.status), ["loading", "error"]);
    // The module calls the loader in ONE place (startAdminLoad): a source guard over components/voice-module/.
    const scan = scanSources(["components/voice-module"], { ext: /\.tsx?$/ });
    const sites = scan.files.flatMap((f) => [...scan.text.get(f)!.matchAll(/\b(?:load|loadAdminFields)\(\)/g)].map(() => f));
    assert.deepEqual(sites, ["components/voice-module/dev-fields/AdminFields.tsx"], "the loader is called only in startAdminLoad");
    // With descriptors given (ON), the described fields render: the presence control for the DOM check above.
    const { prelude } = await prerenderToNodeStream(
      primed(createElement(VoiceModule, { locale: "fr", capabilities: admin, voices: [], value: receptionDraft(ADMIN_VOICE), onChange: () => {}, adminFields: { fields: [{ type: "note", id: "n", text: "N" }] } })),
    );
    let html = "";
    for await (const c of prelude) html += c.toString();
    assert.match(html, /data-vm-admin-described/, "ON + descriptors → drawn");
  });

  await test("(2) each adminField edit = VoiceAdminFields' onPatch → next ClientVoice + voicePatch byte-identical", async () => {
    const { fn } = mockFetch();
    const kit = kitOf(fn);
    await settle();
    const semantic = { ...ADMIN_VOICE, advanced: { ...ADMIN_VOICE.advanced, openaiTurnMode: "semantic_vad", voiceOverrides: { gemini: "mock-voice-g" } } } as unknown as ClientVoice;
    const cases: Array<[string, string | boolean, Record<string, unknown>, ClientVoice]> = [
      // engine: onPatch(engineOptionPatch(id)) for every non-custom option.
      ["engine", "openai-2.1", engineOptionPatch("openai-2.1"), ADMIN_VOICE],
      ["engine", "gemini", engineOptionPatch("gemini"), ADMIN_VOICE],
      ["engine", "xai", engineOptionPatch("xai"), ADMIN_VOICE],
      ["engine", "openai-default", engineOptionPatch("openai-default"), semantic],
      // model: adv({ model: model || null }).
      ["model", "mock-model-a", { advanced: { model: "mock-model-a" } }, ADMIN_VOICE],
      ["model", "", { advanced: { model: null } }, ADMIN_VOICE],
      // voice per engine: trimmed, empty → deleted from the map.
      ["voiceOverride.openai", "  mock-voice-o ", { advanced: { voiceOverrides: { gemini: "mock-voice-g", openai: "mock-voice-o" } } }, semantic],
      ["voiceOverride.gemini", "   ", { advanced: { voiceOverrides: {} } }, semantic],
      // the engine-dependent selects: adv({ field: v }).
      ["openaiTurnMode", "semantic_vad", { advanced: { openaiTurnMode: "semantic_vad" } }, ADMIN_VOICE],
      ["openaiEagerness", "low", { advanced: { openaiEagerness: "low" } }, semantic],
      ["openaiNoiseReduction", "far_field", { advanced: { openaiNoiseReduction: "far_field" } }, ADMIN_VOICE],
      ["openaiReasoning", "high", { advanced: { openaiReasoning: "high" } }, ADMIN_VOICE],
      ["grokReasoning", "none", { advanced: { grokReasoning: "none" } }, ADMIN_VOICE],
    ];
    for (const [id, v, oldPatch, prev] of cases) {
      const patch = kit.patch(id, v, prev);
      assert.ok(patch, `${id}=${JSON.stringify(v)}: a patch`);
      const mine = mergeClientVoice(prev, patch!);
      const brick = mergeClientVoice(prev, oldPatch);
      assert.ok(mine.ok && brick.ok, `${id}: valid`);
      assert.equal(JSON.stringify(mine.value), JSON.stringify(brick.value), `${id}: the next ClientVoice byte-identical`);
      assert.equal(JSON.stringify(voicePatch(prev, mine.value)), JSON.stringify(voicePatch(prev, brick.value)), `${id}: the PUT's voice patch byte-identical`);
    }
    assert.equal(kit.patch("engine", "custom", ADMIN_VOICE), null, "« custom » sends nothing (VoiceAdminFields: if (id !== \"custom\"))");
    assert.equal(kit.patch("openaiTurnMode", "bogus", ADMIN_VOICE), null, "a value outside the enum → nothing");
    assert.equal(kit.patch("unknown", "x", ADMIN_VOICE), null);
    // Presence control: a mutant mapping (another field) differs.
    const mutant = mergeClientVoice(ADMIN_VOICE, { advanced: { openaiReasoning: "high" } });
    const real = mergeClientVoice(ADMIN_VOICE, kit.patch("openaiNoiseReduction", "far_field", ADMIN_VOICE)!);
    assert.ok(mutant.ok && real.ok && JSON.stringify(mutant.value) !== JSON.stringify(real.value), "mutant → RED");
    // The expectations above are VoiceAdminFields' own expressions (`if (id !== "custom") onPatch(engineOptionPatch(id))`,
    // `adv({ model: model || null })`, `if (v.trim()) next[eng] = v.trim(); else delete next[eng]; adv({ voiceOverrides: next })`),
    // pinned against its source until it was deleted with VoiceBrick (git show ac369ba7:components/bricks/voice/VoiceAdminFields.tsx).
    // The descriptors: engine-dependent fields as VoiceAdminFields showed them.
    const openai = kit.fields(ADMIN_VOICE);
    for (const id of ["engine", "model", "voiceOverride.openai", "voiceOverride.gemini", "voiceOverride.xai", "openaiTurnMode", "openaiNoiseReduction", "openaiReasoning", "changes-voice", "prices-note"])
      assert.ok(byId(openai, id), `openai: ${id}`);
    assert.equal(byId(openai, "openaiEagerness"), undefined, "eagerness only in semantic mode");
    assert.ok(byId(kit.fields(semantic), "openaiEagerness"));
    const model = byId(openai, "model") as Extract<AdminField, { type: "select" }>;
    assert.deepEqual(model.options.map((o) => o.value), ["", "mock-model-a"], "OpenAI models only, « aucun » first");
    const grok = kit.fields(mergeClientVoice(ADMIN_VOICE, engineOptionPatch("xai")).ok ? (mergeClientVoice(ADMIN_VOICE, engineOptionPatch("xai")) as { value: ClientVoice }).value : ADMIN_VOICE);
    assert.ok(byId(grok, "grokReasoning") && !byId(grok, "openaiTurnMode") && !byId(grok, "model"), "Grok: its reasoning, no OpenAI field");
    kit.dispose();
  });

  await test("(2) samples « generate »: the SAME request loop and the same states / sentences as VoiceSamplesAdmin", async () => {
    // A mock server: gemini has 12 to render, 6 per POST.
    const run = async (drive: (fetchFn: typeof fetch) => Promise<void>) => {
      __resetSamples();
      let rendered = 0;
      const samples = () => Array.from({ length: rendered }, (_, i) => ({ voiceId: `voice-20${i % 6}`, style: "warm", language: i < 6 ? "fr" : "en", url: `https://example.com/s/${i}.mp3` }));
      const m = mockFetch({
        engines: { gemini: { keySet: true, env: "MOCK_KEY", total: 12 } },
        samples,
        generate: () => {
          rendered = Math.min(12, rendered + 6);
          return { status: 200, body: { generated: 6, failed: [], remaining: 12 - rendered } };
        },
      });
      await drive(m.fn);
      return m.log.filter((r) => r.url !== "/api/admin/product-catalogue" && !r.url.startsWith("/api/admin/users/"));
    };
    // The OLD path: VoiceSamplesAdmin's GET on mount, then GenerateSamples.run()'s exact generateAllSamples call.
    const oldLog = await run(async (f) => {
      await f("/api/voice/samples", { cache: "no-store" });
      const keysOf = () => new Set([...getSamples().byKey.keys()].filter((k) => sampleEngineOf(k.split("/")[0]) === "gemini" && !getSamples().stale.has(k)));
      await generateAllSamples({
        total: 12,
        existing: async () => {
          await loadSamples(f, true);
          return keysOf();
        },
        post: async () => {
          const res = await f(`/api/admin/voice-samples/generate?limit=6&engine=gemini`, { method: "POST" });
          const json = await res.json().catch(() => null);
          return { ok: res.ok, status: res.status, body: res.ok ? json : null };
        },
        onProgress: () => {},
      });
    });
    // The NEW path: the kit's action, recording the action descriptor after every change.
    const seen: string[] = [];
    const otherWhileBusy = new Set<string>();
    const newLog = await run(async (f) => {
      const kit = kitOf(f);
      await settle();
      const snap = () => {
        const a = byId(kit.fields(ADMIN_VOICE), "samples.gemini") as Extract<AdminField, { type: "action" }>;
        const s = `${a.status.kind}|${a.disabled ? "disabled" : "clickable"}|${a.label}|${a.status.text}`;
        if (seen.at(-1) !== s) seen.push(s);
        const other = byId(kit.fields(ADMIN_VOICE), "samples.openai") as Extract<AdminField, { type: "action" }>;
        otherWhileBusy.add(`${a.status.kind === "busy" ? "busy" : "not-busy"}:${other.disabled ? "disabled" : "clickable"}`);
      };
      snap();
      kit.subscribe(snap);
      await kit.action("samples.gemini");
      snap();
      kit.dispose();
    });
    assert.deepEqual(newLog, oldLog, "the same requests, in the same order");
    assert.deepEqual(
      newLog.filter((r) => r.method === "POST").map((r) => r.url),
      ["/api/admin/voice-samples/generate?limit=6&engine=gemini", "/api/admin/voice-samples/generate?limit=6&engine=gemini"],
    );
    const count = (d: number) => P.samplesCount.replace("{done}", String(d)).replace("{total}", "12");
    // Today's clickability (VoiceSamplesAdmin: disabled={!!busy || !!missingKey || (existing >= total && !progress)}):
    // clickable before, disabled while it runs, CLICKABLE again after the run (« tous prêts » is a status, not a lock).
    assert.deepEqual(seen, [
      `idle|clickable|${P.samplesGenerate}|${count(0)}`,
      `busy|disabled|${P.samplesRunning}|${count(0)}`,
      `busy|disabled|${P.samplesRunning}|${count(6)}`,
      `busy|disabled|${P.samplesRunning}|${count(12)} · ${P.samplesDone}`,
      `done|clickable|${P.samplesGenerate}|${count(12)} · ${P.samplesDone}`,
    ]);
    assert.ok(otherWhileBusy.has("busy:disabled") && !otherWhileBusy.has("busy:clickable"), "another engine's button is disabled while one runs");
    assert.ok(otherWhileBusy.has("not-busy:clickable"), "presence: it is clickable otherwise");
    // All ready BEFORE any run → disabled (today: existing >= total && !progress).
    __resetSamples();
    const ready = mockFetch({
      engines: { gemini: { keySet: true, env: "MOCK_KEY", total: 2 } },
      samples: () => [0, 1].map((i) => ({ voiceId: `voice-20${i}`, style: "warm", language: "fr", url: `https://example.com/r/${i}.mp3` })),
    });
    await loadSamples(ready.fn, true);
    const rk = kitOf(ready.fn);
    await settle();
    const r = byId(rk.fields(ADMIN_VOICE), "samples.gemini") as Extract<AdminField, { type: "action" }>;
    assert.equal(r.disabled, true, "all ready before a run → disabled");
    assert.equal(r.status.kind, "done");
    rk.dispose();
    // A missing key: the sentence (plain text) and no request.
    __resetSamples();
    const m = mockFetch({ engines: { xai: { keySet: false, env: "MOCK_XAI_KEY" } } });
    const kit = kitOf(m.fn);
    await settle();
    const note = byId(kit.fields(ADMIN_VOICE), "samples.xai.missingKey") as Extract<AdminField, { type: "note" }>;
    assert.equal(note.text, P.samplesMissingKey.replace("<k>{env}</k>", "MOCK_XAI_KEY"));
    const xai = byId(kit.fields(ADMIN_VOICE), "samples.xai") as Extract<AdminField, { type: "action" }>;
    assert.equal(xai.disabled, true, "no key → disabled, as today");
    assert.equal(xai.status.live, "polite", "the count line is announced, as today");
    const set = kit.fields(ADMIN_VOICE);
    assert.ok(!set.fields.some((f) => f.id.startsWith("samples.")) && set.tail!.some((f) => f.id === "samples.xai"), "the samples are the tail (drawn last)");
    const before = m.log.length;
    await kit.action("samples.xai");
    assert.equal(m.log.length, before, "missing key → no request (VoiceSamplesAdmin's run guard)");
    kit.dispose();
  });

  await test("(3) no supplier word in the module or reception.ts (planted presence reported); the kit only via import()", async () => {
    const { SUPPLIERS } = (await import("../tenant-bundle-match.mjs")) as { SUPPLIERS: string[] };
    assert.ok(SUPPLIERS.includes("gemini") && SUPPLIERS.includes("openai"), "the guard's list");
    const re = new RegExp(SUPPLIERS.map((s) => s.replace(/[-]/g, "\\-")).join("|"), "i");
    const hits = (text: string) => text.split("\n").filter((l) => re.test(l));
    const scan = scanSources(["components/voice-module"], { ext: /\.(tsx?|css)$/ });
    assert.ok(scan.files.length >= 20, "the scan read the module");
    const files = [...scan.files.map((f) => [f, scan.text.get(f)!] as const), ["components/voice-module-adapters/reception.ts", read("components/voice-module-adapters/reception.ts")] as const];
    const bad = files.flatMap(([f, t]) => hits(t).map((l) => `${f}: ${l.trim()}`));
    assert.deepEqual(bad, [], "no supplier word");
    assert.ok(hits('const label = "Gemini 3.8 Live";').length === 1, "sensor: a planted supplier word is reported");
    assert.ok(hits(read("components/bricks/voice/reception-admin-fields.ts")).length > 0, "presence: the kit does name suppliers");
    // Reached only through the dynamic import() in ReceptionVoiceModule (no static importer anywhere).
    const all = scanSources(["app", "components", "lib"], { ext: /\.tsx?$/ });
    const importers = all.files.filter((f) => /reception-admin-fields/.test(all.text.get(f)!.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")) && !f.endsWith("reception-admin-fields.ts"));
    assert.deepEqual(importers, ["components/bricks/voice/ReceptionVoiceModule.tsx"]);
    const rvm = read("components/bricks/voice/ReceptionVoiceModule.tsx");
    assert.match(rvm, /await import\("\.\/reception-admin-fields"\)/);
    assert.doesNotMatch(rvm, /^import\s+(?!type)[^;]*from\s+"\.\/reception-admin-fields"/m, "never a value import");
  });

  console.log(`\nvoice-module-admin-described: ${passed} passed`);
}

void ({} as VoiceModuleEdit);
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
