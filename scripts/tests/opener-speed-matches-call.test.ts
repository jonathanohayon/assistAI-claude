// The pre-rendered opener of a reception call must play at the speed the
// live OpenAI call speaks. The CALL's speed is the worker's: tamara-voice
// mapOpenAI(payload.voiceProfile, { speed: payload.speed }).speed (base x
// style factor x PACE_FACTOR, clamped, 2 decimals). The OPENER's speed is
// the `speed` its render receives (absent = OpenAI's default 1.0).
//
// Driven through the real payload composition (inboundCallVoice ->
// toEngineSettings -> withCallLanguageHint, JSON round trip) and the real
// opener entry (resolveOpenerAudio, used by the greeting-audio route and the
// warm) on fake I/O. No DB, never a real render.
//   1. the 30-case equality (pace x style x base, switch on) + switch-off
//      column cases; a mutant (the opener on servedV1Speed again) -> red;
//   2. byte-identical: a warm / 1.0 / normal account renders with no speed
//      field, on today's key (openerHash(text));
//   3. (a) speed != 1.0 and ONLY the old 1.0 neutral row cached -> nothing
//      served, the background render started once; (b) after it completes ->
//      served, at the matched speed; (c) speed 1.0 -> today's row, same key;
//   4. a styled miss serves the neutral audio only at the call's speed;
//   5. the over-limit case -> 1.5;
//   6. opener_render_failed: one event per failing render, { reason } only,
//      classified admin, never tenant-readable; a hanging / throwing sender
//      never changes the answer.
// Run with:  npx tsx scripts/tests/opener-speed-matches-call.test.ts

import assert from "node:assert/strict";

import { mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { eventsForViewer, isAdminOnlyEvent } from "../../lib/engine-visibility";
import { EVENT_CLASSES } from "../../lib/event-classes";
import {
  OPENER_RENDER_FAILED_EVENT,
  openerCacheHash,
  openerDeps,
  openerNeutralHash,
  openerRenderFailure,
  resolveOpenerAudio,
  type OpenerRenderFailure,
} from "../../lib/greeting-opener";
import { openerHash } from "../../lib/opener";
import { fromInboundColumns } from "../../lib/voice/adapters";
import type { Voice } from "../../lib/voice/contract";
import { servedCallSpeedOpenai, servedV1Speed, toEngineSettings, withCallLanguageHint } from "../../lib/voice/engine";
import { receptionistServedVoice } from "../../lib/voice/reception-stored-voice";
import { inboundCallVoice, inboundTodayModel, type InboundCallConfig } from "../../lib/voice/inbound-call-voice";

const UID = "00000000-0000-4000-8000-00000000f501";
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };
const TEXT = "Hello! How can I help you?";

type Row = InboundCallConfig & { id: string; userId: string; voice: string; model: string; voiceConfig: unknown };
type Pace = "very_slow" | "slow" | "normal" | "fast" | "very_fast";

function row(speed: number, pace: Pace, style: Voice["style"] | null): Row {
  const r: Row = {
    id: "00000000-0000-4000-8000-00000000f5a1",
    userId: UID,
    voice: "marin",
    model: "gpt-realtime-2",
    speed,
    realtimeProvider: null,
    voiceProfile: { pace },
    noiseReductionLevel: 8,
    primaryLanguage: "fr",
    voiceConfig: null,
  };
  if (style) r.voiceConfig = JSON.parse(JSON.stringify({ ...fromInboundColumns(r), style }));
  return r;
}

function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}
const OFF = { RECEPTION_STORED_VOICE: undefined };
const ON = { RECEPTION_STORED_VOICE: "on" };

/** The worker side: the receptionist payload the web builds, read by tamara-voice's own mapOpenAI. */
function workerSpeed(r: Row): number {
  const voice = inboundCallVoice({ config: r, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
  const engine = toEngineSettings(voice, { defaultModel: inboundTodayModel(r), stored: null });
  const payload = JSON.parse(JSON.stringify(withCallLanguageHint(engine, { language: "fr", fromAgent: false })));
  assert.equal(payload.realtimeProvider, "openai");
  return mapOpenAI(resolveVoiceProfile(payload.voiceProfile), { model: payload.model, speed: payload.speed, primaryLanguage: "fr", webhookMode: false }).speed;
}

/** The opener side: the speed the opener render receives on a cold cache (absent = 1.0). */
async function openerRender(r: Row): Promise<Record<string, unknown>> {
  const prev = { ...openerDeps };
  const renders: Array<Record<string, unknown>> = [];
  openerDeps.get = async () => null;
  openerDeps.put = async () => {};
  openerDeps.render = async (o) => {
    renders.push({ ...o });
    return { pcm: Buffer.from("x"), sampleRate: 24000 };
  };
  try {
    const { pending } = await resolveOpenerAudio({ config: r, userId: UID, text: TEXT, language: "fr" });
    await pending;
    assert.equal(renders.length, 1, "one render on a cold cache");
    return renders[0];
  } finally {
    Object.assign(openerDeps, prev);
  }
}
const speedOf = (o: Record<string, unknown>) => (typeof o.speed === "number" ? o.speed : 1);

type Fake = { store: Map<string, Buffer>; gets: string[]; renders: Array<Record<string, unknown>>; failures: Array<[string, OpenerRenderFailure]> };
const keyOf = (k: { userId: string; textHash: string; voice: string; language: string }) => `${k.userId}|${k.textHash}|${k.voice}|${k.language}`;

/** Runs fn on fake opener I/O (a shared store); render / failure sink replaceable. */
async function onFakes<T>(
  fn: (f: Fake) => Promise<T>,
  opts: { render?: (o: Record<string, unknown>) => Promise<{ pcm: Buffer; sampleRate: number }>; renderFailed?: (u: string, r: OpenerRenderFailure) => Promise<void>; store?: Map<string, Buffer> } = {},
): Promise<T> {
  const prev = { ...openerDeps };
  const f: Fake = { store: opts.store ?? new Map(), gets: [], renders: [], failures: [] };
  openerDeps.get = async (k) => {
    f.gets.push(keyOf(k));
    const pcm = f.store.get(keyOf(k));
    return pcm ? ({ audioPcm: pcm, voice: k.voice, sampleRate: 24000 } as never) : null;
  };
  openerDeps.put = async (k, pcm) => {
    f.store.set(keyOf(k), pcm);
  };
  openerDeps.render = async (o) => {
    f.renders.push({ ...o });
    return opts.render ? opts.render({ ...o }) : { pcm: Buffer.from(`speed=${o.speed ?? 1}`), sampleRate: 24000 };
  };
  openerDeps.renderFailed = opts.renderFailed ?? (async (u, r) => void f.failures.push([u, r]));
  try {
    return await fn(f);
  } finally {
    Object.assign(openerDeps, prev);
  }
}

const PACES: Pace[] = ["very_slow", "slow", "normal", "fast", "very_fast"];

async function main() {
  // ── 1. The 30-case equality (+ switch off) ──────────────────────────────
  const cases: Array<{ label: string; env: Record<string, string | undefined>; r: Row }> = [];
  for (const pace of PACES) {
    for (const style of ["warm", "calm", "dynamic"] as const) {
      for (const base of [1, 1.2]) cases.push({ label: `on ${style} ${pace} ${base}`, env: ON, r: row(base, pace, style) });
    }
    // Switch off: the columns' speed and pace (a stored non-warm style is ignored off).
    for (const base of [0.9, 1, 1.2]) cases.push({ label: `off ${pace} ${base}`, env: OFF, r: row(base, pace, base === 1.2 ? "calm" : null) });
  }
  // The professional style too (not in the 30).
  cases.push({ label: "on professional slow 1.2", env: ON, r: row(1.2, "slow", "professional") });
  for (const c of cases) {
    const call = withEnv(c.env, () => workerSpeed(c.r));
    const opener = speedOf(await withEnv(c.env, () => openerRender(c.r)));
    assert.equal(opener, call, `${c.label}: the opener renders at the call's speed`);
  }
  // Sensors: the matrix holds distinct speeds, and a mutant opener (servedV1Speed again) disagrees.
  assert.equal(withEnv(ON, () => workerSpeed(row(1, "slow", "calm"))), 0.83);
  assert.equal(withEnv(OFF, () => workerSpeed(row(1, "fast", null))), 1.15);
  const mutant = (c: (typeof cases)[number]) => withEnv(c.env, () => servedV1Speed(receptionistServedVoice(c.r, c.r.model), "openai"));
  const mutantRed = cases.filter((c) => mutant(c) !== withEnv(c.env, () => workerSpeed(c.r))).length;
  assert.ok(mutantRed >= 20, `mutant: the opener on servedV1Speed disagrees with the call (${mutantRed} cases)`);
  console.log(`ok: 1. ${cases.length} cases: the opener renders at the worker's OpenAI speed; mutant (servedV1Speed) red on ${mutantRed}`);

  // ── 2. Byte-identical at speed 1 ────────────────────────────────────────
  for (const [label, env, r] of [
    ["off, columns 1.0 normal", OFF, row(1, "normal", null)],
    ["on, warm 1.0 normal", ON, row(1, "normal", "warm")],
    ["on, NULL stored", ON, row(1, "normal", null)],
  ] as const) {
    await onFakes(async (f) => {
      const { hit, pending } = await withEnv(env, () => resolveOpenerAudio({ config: r, userId: UID, text: TEXT, language: "fr" }));
      assert.equal(hit, null);
      await pending;
      const todayKey = keyOf({ userId: UID, textHash: openerHash(TEXT), voice: "marin", language: "fr" });
      assert.deepEqual(f.gets, [todayKey], `${label}: today's key, exactly`);
      assert.deepEqual(f.renders, [{ text: TEXT, voice: "marin", model: "gpt-realtime-2" }], `${label}: today's render options, no speed field`);
      assert.deepEqual([...f.store.keys()], [todayKey]);
    });
  }
  assert.equal(openerNeutralHash(TEXT, 1), openerHash(TEXT), "neutral hash at 1 = today's");
  assert.notEqual(openerNeutralHash(TEXT, 1.15), openerHash(TEXT), "another speed → another key");
  assert.notEqual(openerNeutralHash(TEXT, 0.92), openerCacheHash(TEXT, { tone: "", speed: 0.92 }), "never a styled key");
  console.log("ok: 2. speed 1 (warm / default pace / base 1.0, off or on): no speed field, today's key");

  // ── 3. The fallback rule: three cases ─────────────────────────────────────────────
  {
    const fast = row(1, "fast", null); // switch off, pace fast → the call speaks 1.15
    const oldKey = keyOf({ userId: UID, textHash: openerHash(TEXT), voice: "marin", language: "fr" });
    const store = new Map([[oldKey, Buffer.from("old-1.0")]]);
    await onFakes(
      async (f) => {
        // (a) speed != 1.0 and ONLY the old 1.0 neutral row cached → nothing served, never that audio.
        const a = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(a.hit, null, "(a) speed != 1.0, only the old 1.0 row cached: nothing served (204)");
        assert.ok(!f.gets.includes(oldKey), "(a) the old 1.0 row is never even looked up");
        await a.pending;
        assert.deepEqual(f.renders, [{ text: TEXT, voice: "marin", model: "gpt-realtime-2", speed: 1.15 }], "(a) the background render started once, at 1.15");
        // (b) after the background render completes → served, at the matched speed.
        const b = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(b.hit?.audioPcm.toString(), "speed=1.15", "(b) after the render: served, at the matched speed");
        assert.equal(b.pending, null);
        assert.equal(f.renders.length, 1, "(b) no second render");
        // (c) speed 1.0 / default pace → today's row, the same key, byte-identical.
        const c = await withEnv(OFF, () => resolveOpenerAudio({ config: row(1, "normal", null), userId: UID, text: TEXT, language: "fr" }));
        assert.equal(c.hit?.audioPcm.toString(), "old-1.0", "(c) speed 1.0: today's row, the same key");
        assert.equal(f.renders.length, 1);
      },
      { store },
    );
    console.log("ok: 3. (a) speed != 1.0 + only the 1.0 row cached → nothing served, one render; (b) then served at the matched speed; (c) 1.0 → today's row");
  }

  // ── 4. A styled miss serves the neutral audio only at the call's speed ─
  {
    const calmSlow = row(1, "slow", "calm"); // the call speaks 0.83
    const k1 = keyOf({ userId: UID, textHash: openerHash(TEXT), voice: "marin", language: "fr" });
    await onFakes(
      async (f) => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(s.hit, null, "styled miss + only the 1.0 neutral row → nothing served");
        await s.pending;
        assert.equal(f.renders.length, 1);
        assert.equal(f.renders[0].speed, 0.83, "the styled render at the call's speed");
      },
      { store: new Map([[k1, Buffer.from("old-1.0")]]) },
    );
    const k083 = keyOf({ userId: UID, textHash: openerNeutralHash(TEXT, 0.83), voice: "marin", language: "fr" });
    await onFakes(
      async () => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(s.hit?.audioPcm.toString(), "neutral-0.83", "styled miss + the neutral row AT the call's speed → served meanwhile");
        await s.pending;
      },
      { store: new Map([[k083, Buffer.from("neutral-0.83")]]) },
    );
    // The styled render failing → the neutral render at the SAME speed.
    await onFakes(
      async (f) => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        await s.pending;
        assert.deepEqual(f.renders.map((r) => [("tone" in r) as boolean, r.speed]), [[true, 0.83], [false, 0.83]], "styled failed → neutral at 0.83");
        assert.equal(f.store.get(k083)?.toString(), "ok", "the neutral row at 0.83");
      },
      {
        render: async (o) => {
          if (o.tone) throw new Error("render timeout");
          return { pcm: Buffer.from("ok"), sampleRate: 24000 };
        },
      },
    );
    console.log("ok: 4. a styled miss serves the neutral audio only when rendered at the call's speed; its fallback render is at that speed");
  }

  // ── 5. Over the limit → 1.5 ─────────────────────────────────────────────
  {
    const over = row(1.2, "very_fast", "dynamic");
    assert.equal(speedOf(await withEnv(ON, () => openerRender(over))), 1.5, "dynamic + very_fast at 1.2 → 1.5 (was 1.685)");
    assert.equal(withEnv(ON, () => servedCallSpeedOpenai(receptionistServedVoice(over, over.model))), 1.5);
    console.log("ok: 5. the over-limit case renders at 1.5");
  }

  // ── 6. opener_render_failed ─────────────────────────────────────────────
  {
    assert.equal(OPENER_RENDER_FAILED_EVENT, "opener_render_failed");
    assert.equal(EVENT_CLASSES[OPENER_RENDER_FAILED_EVENT], "admin", "classified admin");
    assert.equal(isAdminOnlyEvent(OPENER_RENDER_FAILED_EVENT), true, "admin-only");
    const rows = [{ event: OPENER_RENDER_FAILED_EVENT, metadata: { reason: "timeout" }, message: "x", level: "warn" }];
    assert.deepEqual(eventsForViewer(rows, false), [], "a tenant's read never returns it");
    assert.equal(eventsForViewer(rows, true).length, 1, "sensor: the admin's read does");
    assert.equal(openerRenderFailure(new Error("render timeout")), "timeout");
    assert.equal(openerRenderFailure(new Error('realtime error: {"secret":"x"}')), "realtime_error");
    assert.equal(openerRenderFailure(new Error("WS closed")), "other");
    assert.equal(openerRenderFailure("boom"), "other");

    const fast = row(1, "fast", null);
    const failing = async () => {
      throw new Error("render timeout");
    };
    // One event on a failing neutral render: { reason } only, the account's id.
    await onFakes(
      async (f) => {
        const r = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(r.hit, null);
        await r.pending;
        assert.deepEqual(f.failures, [[UID, "timeout"]], "ONE event, the closed reason only");
      },
      { render: failing },
    );
    // A styled render failing then its neutral render failing: one event per failed render.
    await onFakes(
      async (f) => {
        const r = await withEnv(ON, () => resolveOpenerAudio({ config: row(1, "slow", "calm"), userId: UID, text: TEXT, language: "fr" }));
        await r.pending;
        assert.deepEqual(f.failures, [[UID, "timeout"], [UID, "timeout"]]);
      },
      { render: failing },
    );
    // The default sender: metadata { reason } and nothing else, an event (logEvent), source web.
    const src = (await import("node:fs")).readFileSync(new URL("../../lib/greeting-opener.ts", import.meta.url), "utf8");
    assert.match(src, /logEvent\(\{ source: "web", event: OPENER_RENDER_FAILED_EVENT, level: "warn", message: "The opener audio render failed\.", userId, metadata: \{ reason \} \}\)/);
    // A hanging / throwing / rejecting sender never changes the answer nor blocks the render.
    for (const [label, sink] of [
      ["hanging", () => new Promise<void>(() => {})],
      ["throwing", () => {
        throw new Error("sink");
      }],
      ["rejecting", async () => {
        throw new Error("sink");
      }],
    ] as const) {
      await onFakes(
        async () => {
          const r = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
          assert.equal(r.hit, null, `${label} sender: the answer unchanged`);
          const done = await Promise.race([r.pending!.then(() => "done"), new Promise((res) => setTimeout(() => res("hung"), 500))]);
          assert.equal(done, "done", `${label} sender: the background render settles`);
        },
        { render: failing, renderFailed: sink as never },
      );
    }
    // A successful render logs nothing.
    await onFakes(async (f) => {
      await (await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }))).pending;
      assert.deepEqual(f.failures, []);
    });
    console.log("ok: 6. opener_render_failed: one event per failed render ({ reason } only), admin-only, a bad sender never changes the answer");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
