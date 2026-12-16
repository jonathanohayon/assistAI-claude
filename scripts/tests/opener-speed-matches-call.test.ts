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
//   5. the OpenAI band (VP Q8): over -> 1.10, under -> 0.90;
//   6. opener_render_failed: one event per failing render, { reason } only,
//      classified admin, never tenant-readable; a hanging / throwing sender
//      never changes the answer.
// Run with:  npx tsx scripts/tests/opener-speed-matches-call.test.ts

import assert from "node:assert/strict";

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
import { servedOpenaiModel } from "../../lib/openai-latest-model";
import { servedCallSpeedOpenai, servedV1Speed } from "../../lib/voice/engine";
import { receptionistServedVoice } from "../../lib/voice/reception-stored-voice";
// The 46-case table and the worker-side speed: shared (the « Écouter » preview reuses them).
import { OFF, ON, UID, openerSpeedCases, row, withEnv, workerSpeed, type Row } from "./fixtures/opener-speed-cases";

const TEXT = "Hello! How can I help you?";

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

async function main() {
  // ── 1. The 30-case equality (+ switch off) ──────────────────────────────
  const cases = openerSpeedCases();
  for (const c of cases) {
    const call = withEnv(c.env, () => workerSpeed(c.r));
    const opener = speedOf(await withEnv(c.env, () => openerRender(c.r)));
    assert.equal(opener, call, `${c.label}: the opener renders at the call's speed`);
  }
  // Sensors: the matrix holds distinct speeds, and a mutant opener (servedV1Speed again) disagrees.
  // Voice v2: a style is never a speed factor; calm at pace normal speaks its
  // STOP (slow), the same speed as a warm voice at pace slow.
  const calmNormal = withEnv(ON, () => workerSpeed(row(1, "normal", "calm")));
  assert.notEqual(calmNormal, 1, "calm at pace normal is off the base speed");
  assert.equal(calmNormal, withEnv(ON, () => workerSpeed(row(1, "slow", "warm"))), "calm = the slow stop");
  assert.equal(withEnv(ON, () => workerSpeed(row(1, "slow", "calm"))), calmNormal, "calm + slow = the slow stop (no factor on top)");
  assert.ok(withEnv(OFF, () => workerSpeed(row(1, "fast", null))) > 1, "fast is above the base speed");
  const mutant = (c: (typeof cases)[number]) => withEnv(c.env, () => servedV1Speed(receptionistServedVoice(c.r, c.r.model)));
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
      // 2026-12-16: the opener renders with the call's SERVED model (servedOpenaiModel of the column), read from the resolver.
      assert.deepEqual(f.renders, [{ text: TEXT, voice: "marin", model: servedOpenaiModel(r.model) }], `${label}: today's render options (the served model), no speed field`);
      assert.deepEqual([...f.store.keys()], [todayKey]);
    });
  }
  assert.equal(openerNeutralHash(TEXT, 1), openerHash(TEXT), "neutral hash at 1 = today's");
  assert.notEqual(openerNeutralHash(TEXT, 1.15), openerHash(TEXT), "another speed → another key");
  assert.notEqual(openerNeutralHash(TEXT, 0.92), openerCacheHash(TEXT, { tone: "", speed: 0.92 }), "never a styled key");
  console.log("ok: 2. speed 1 (warm / default pace / base 1.0, off or on): no speed field, today's key");

  // ── 3. The fallback rule: three cases ─────────────────────────────────────────────
  {
    const fast = row(1, "fast", null); // switch off, pace fast → the call speaks the fast stop
    const FAST = withEnv(OFF, () => workerSpeed(fast));
    assert.equal(FAST, 1.05, "voice v2: the fast stop on OpenAI (tamara-voice OPENAI_SPEED_BY_STOP[3])");
    const oldKey = keyOf({ userId: UID, textHash: openerHash(TEXT), voice: "marin", language: "fr" });
    const store = new Map([[oldKey, Buffer.from("old-1.0")]]);
    await onFakes(
      async (f) => {
        // (a) speed != 1.0 and ONLY the old 1.0 neutral row cached → nothing served, never that audio.
        const a = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(a.hit, null, "(a) speed != 1.0, only the old 1.0 row cached: nothing served (204)");
        assert.ok(!f.gets.includes(oldKey), "(a) the old 1.0 row is never even looked up");
        await a.pending;
        assert.deepEqual(f.renders, [{ text: TEXT, voice: "marin", model: servedOpenaiModel(fast.model), speed: FAST }], "(a) the background render started once, at the call's speed (the served model)");
        // (b) after the background render completes → served, at the matched speed.
        const b = await withEnv(OFF, () => resolveOpenerAudio({ config: fast, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(b.hit?.audioPcm.toString(), `speed=${FAST}`, "(b) after the render: served, at the matched speed");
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
    const calmSlow = row(1, "slow", "calm");
    // The call's speed (the slow stop through tamara-voice mapOpenAI), off the base speed.
    const CS = withEnv(ON, () => workerSpeed(calmSlow));
    assert.notEqual(CS, 1, "calm + slow is off the base speed");
    const k1 = keyOf({ userId: UID, textHash: openerHash(TEXT), voice: "marin", language: "fr" });
    await onFakes(
      async (f) => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(s.hit, null, "styled miss + only the 1.0 neutral row → nothing served");
        await s.pending;
        assert.equal(f.renders.length, 1);
        assert.equal(f.renders[0].speed, CS, "the styled render at the call's speed");
      },
      { store: new Map([[k1, Buffer.from("old-1.0")]]) },
    );
    const k083 = keyOf({ userId: UID, textHash: openerNeutralHash(TEXT, CS), voice: "marin", language: "fr" });
    await onFakes(
      async () => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        assert.equal(s.hit?.audioPcm.toString(), `neutral-${CS}`, "styled miss + the neutral row AT the call's speed → served meanwhile");
        await s.pending;
      },
      { store: new Map([[k083, Buffer.from(`neutral-${CS}`)]]) },
    );
    // The styled render failing → the neutral render at the SAME speed.
    await onFakes(
      async (f) => {
        const s = await withEnv(ON, () => resolveOpenerAudio({ config: calmSlow, userId: UID, text: TEXT, language: "fr" }));
        await s.pending;
        assert.deepEqual(f.renders.map((r) => [("tone" in r) as boolean, r.speed]), [[true, CS], [false, CS]], "styled failed → neutral at the same speed");
        assert.equal(f.store.get(k083)?.toString(), "ok", "the neutral row at the call's speed");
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

  // ── 5. Over the band → the OpenAI band's top, 1.10 (VP Q8) ──────────────
  // A legacy custom speed of 1.2 at the very fast stop: base x the stop's
  // factor is above the band, so the call (tamara-voice mapOpenAI) and the
  // opener both speak 1.10. The stored 1.2 is kept.
  {
    const over = row(1.2, "very_fast", "dynamic");
    assert.equal(speedOf(await withEnv(ON, () => openerRender(over))), 1.1, "dynamic + very_fast at 1.2 → 1.10 (the band's top)");
    assert.equal(withEnv(ON, () => servedCallSpeedOpenai(receptionistServedVoice(over, over.model))), 1.1);
    const under = row(0.6, "very_slow", "calm");
    assert.equal(withEnv(ON, () => servedCallSpeedOpenai(receptionistServedVoice(under, under.model))), 0.9, "0.6 at very slow → 0.90 (the band's bottom)");
    console.log("ok: 5. the over-band case renders at 1.10, the under-band case at 0.90");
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
