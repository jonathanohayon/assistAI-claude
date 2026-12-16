// The TEST-ONLY fake mic transport can't reach a real build (components/voice-module-adapters/test-fake-gate.ts,
// test-fake-transport.ts; the harness's --voice-fake: scripts/lib/voice-fake-app.mjs).
//   1. SOURCE GUARD on the tree: the door's constant is false (its OFF line once, never ON), the gate reads no
//      runtime value, its ONLY reference to the fake is the guarded dynamic import, no other app file names the
//      fake or the constant. PRESENCE: planted mutants (a static import elsewhere, the door ON, an env read, an
//      unguarded import, a second import, the constant named elsewhere) are each reported.
//   2. FACTORIES: with the tree's door, withTestFake returns the site's REAL startTest (identity), and the
//      adapters' factories run their real transport (their deps are called). PRESENCE: a FLIPPED copy of the
//      gate (the harness's own flip) returns the fake: no deps, the fake's phases, limit, lines and ends.
//   3. BUILD SCAN (scripts/check-voice-fake-absent.mjs): its canary is seen; a blinded scan fails the command; a
//      clean build passes; a planted marker chunk / a planted import / an on-demand server chunk are RED; an
//      empty dir is not a pass; --expect-present needs the marker.
//   4. The tenant-bundle matcher reports the marker (any page / loaded chunk carrying it is RED in the gate).
//   5. The harness's flip and options.
// Mock data only. Run with: npx tsx scripts/tests/voice-fake-gate.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { withTestFake, type StartTest } from "../../components/voice-module-adapters/test-fake-gate";
import { FAKE_LIMIT_MS, FAKE_MARKER } from "../../components/voice-module-adapters/test-fake-transport";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { createReceptionStartTest } from "../../components/voice-module-adapters/reception-test";
import { VoiceTestError } from "../../components/voice-module/test-messages";
import type { VoiceTestSession } from "../../components/voice-module/types";
import { CANARY, FAKE_WORDS, main as scanMain, runCanary, scanBuild, verdict } from "../check-voice-fake-absent.mjs";
import { hits, TEST_ONLY_MARKERS } from "../tenant-bundle-match.mjs";
import {
  FAKE_FILE,
  GATE_FILE,
  GATE_OFF_LINE,
  GATE_ON_LINE,
  VOICE_FAKE_SUITES,
  fakeGateProblems,
  makeVoiceFakeCopy,
  removeVoiceFakeCopy,
  voiceFakeCopyDir,
  voiceFakeFlippedOn,
  voiceFakeOptionProblem,
} from "../lib/voice-fake-app.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

async function main() {
  // ── 1. The source guard ────────────────────────────────────────────────
  const gate = read(GATE_FILE);
  const others: { path: string; text: string }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(tsx?|mjs|js|cjs)$/.test(e.name)) others.push({ path: rel, text: read(rel) });
    }
  };
  for (const d of ["app", "components", "lib", "i18n"]) walk(d);
  for (const f of readdirSync(ROOT)) if (/\.(ts|mjs|js)$/.test(f)) others.push({ path: f, text: read(f) });
  assert.ok(others.length > 200 && others.some((f) => f.path === "components/voice-module-adapters/vox-test.ts"), `the guard reads the app's sources (${others.length} files)`);
  assert.deepEqual(fakeGateProblems(gate, others), [], "the tree's door is shut");
  console.log(`ok: source guard: ${GATE_FILE} holds « ${GATE_OFF_LINE} » once, the fake only behind it; ${others.length} other app files never name it`);

  const mutants: [string, string, { path: string; text: string }[], RegExp][] = [
    ["a static import in another file", gate, [...others, { path: "components/x.tsx", text: 'import { fakeStartTest } from "../voice-module-adapters/test-fake-transport";' }], /components\/x\.tsx: names the fake module/],
    ["the door ON", voiceFakeFlippedOn(gate), others, /the door is ON/],
    ["an env read in the gate", gate.replace("return real;", 'if (process.env.NEXT_PUBLIC_X === "1") return real;\n  return real;'), others, /reads a runtime value/],
    ["an unguarded import", gate.replace("if (VOICE_TEST_FAKE) return async", "return async"), others, /not the dynamic one/],
    ["a second import", gate.replace("return real;", 'void import("./test-fake-transport");\n  return real;'), others, /referenced 2 times/],
    ["the constant named elsewhere", gate, [...others, { path: "lib/y.ts", text: "export const VOICE_TEST_FAKE = true;" }], /lib\/y\.ts: names the door's constant/],
  ];
  for (const [what, g, o, re] of mutants) {
    const p = fakeGateProblems(g, o);
    assert.ok(p.some((x: string) => re.test(x)), `planted ${what}: reported (${JSON.stringify(p)})`);
  }
  console.log(`ok: source guard presence: ${mutants.length} planted mutants each reported`);

  // ── 2. The factories: real with the tree's door; the fake only in a flipped copy ──
  const real: StartTest = async () => {
    throw new Error("real");
  };
  assert.equal(withTestFake("vox", real), real, "vox: the real startTest itself");
  assert.equal(withTestFake("reception", real), real, "reception: the real startTest itself");
  let loads = 0;
  await assert.rejects(
    createReceptionStartTest({}, { load: async () => (loads++, (async () => { throw new Error("room"); }) as never), createAudio: () => null })(),
    (e: unknown) => e instanceof VoiceTestError,
  );
  assert.equal(loads, 1, "reception's factory: its real transport loaded (deps.load called)");
  let asked = 0;
  const voxDeps = {
    fetch: async () => new Response("{}", { status: 500 }),
    getUserMedia: async () => {
      asked++;
      throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
    },
  };
  await assert.rejects(
    createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxDeps as never)(),
    (e: unknown) => e instanceof VoiceTestError && e.reason === "mic_refused",
  );
  assert.equal(asked, 1, "vox's factory: its real transport asked the microphone (deps called)");
  console.log("ok: door shut: withTestFake returns the real startTest (identity); both factories run their real transports");

  // PRESENCE: the harness's flipped copy of the gate returns the fake.
  const tmp = mkdtempSync(path.join(os.tmpdir(), "voice-fake-gate-"));
  try {
    const flipped = voiceFakeFlippedOn(gate).replace('"./test-fake-transport"', JSON.stringify(path.join(ROOT, FAKE_FILE)));
    const file = path.join(tmp, "gate-flipped.ts");
    writeFileSync(file, flipped);
    const m = (await import(pathToFileURL(file).href)) as { withTestFake: typeof withTestFake };
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
    const fake = m.withTestFake("vox", real);
    assert.notEqual(fake, real, "presence: the flipped door returns another startTest");
    const run = async (scenario: string) => {
      store.set(FAKE_MARKER, scenario);
      const phases: string[] = [];
      const s = (await fake(undefined, { onPhase: (p) => phases.push(p) })) as VoiceTestSession;
      return { s, phases };
    };
    const { s, phases } = await run("limit");
    assert.deepEqual(phases, ["mic", "connecting"], "the fake goes through the adapters' phases");
    assert.equal(s.limitMs, FAKE_LIMIT_MS);
    assert.equal(s.metered, true);
    const lines: string[] = [];
    s.onLine((l) => lines.push(l.who));
    assert.deepEqual(lines, ["agent", "caller"], "its lines, replayed");
    const ended = await new Promise<{ state: string; reason?: string }>((res) => s.onState((state, d) => state !== "live" && res({ state, reason: d?.reason })));
    assert.deepEqual(ended, { state: "ended", reason: "limit" });
    const lost = (await run("lost")).s;
    assert.deepEqual(await new Promise((res) => lost.onState((state, d) => state !== "live" && res([state, d?.reason]))), ["error", "connection_lost"]);
    store.set(FAKE_MARKER, "mic_refused");
    await assert.rejects(fake(), (e: unknown) => e instanceof VoiceTestError && e.reason === "mic_refused");
    store.set(FAKE_MARKER, "asking");
    const pending = await Promise.race([fake().then(() => "resolved"), new Promise((r) => setTimeout(() => r("pending"), 50))]);
    assert.equal(pending, "pending", "asking: the prompt never answers");
    console.log("ok: presence: the FLIPPED door returns the fake (phases mic → connecting, limit 120 s, metered, lines, limit / lost ends, mic refused, asking held)");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }

  // ── 3. The build scan ──────────────────────────────────────────────────
  assert.deepEqual(FAKE_WORDS[0], FAKE_MARKER, "the scan looks for the fake's own marker");
  assert.ok(read(FAKE_FILE).includes(`"${FAKE_MARKER}"`), "the marker is a literal in the fake module");
  const c = runCanary();
  assert.ok(c.seen, `the canary is seen (${JSON.stringify(c.rows)})`);
  assert.equal(c.rows.length, CANARY.length);
  const logs: string[] = [];
  assert.equal(scanMain(["--canary-only"], { canary: () => runCanary({ scan: () => ({ files: 1, hits: [] }) }), log: (l: string) => logs.push(l) }), 1, "a blinded scan fails the command");
  assert.match(logs.join("\n"), /MISSED/);
  const b = mkdtempSync(path.join(os.tmpdir(), "voice-fake-build-"));
  try {
    const plant = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(b, rel)), { recursive: true });
      writeFileSync(path.join(b, rel), text);
    };
    assert.equal(verdict(b).pass, false, "an empty dir is not a pass");
    assert.match(verdict(b).line, /nothing scanned/);
    plant("static/chunks/app.js", 'self.a=function(){return "real transport"};');
    plant("server/chunks/ssr/page.js", "module.exports={};");
    // A server source map carrying the GATE's source (its dead branch names the fake's module): not the fake.
    plant("server/chunks/ssr/voice.js.map", JSON.stringify({ sourcesContent: ['if (VOICE_TEST_FAKE) return async () => (await import("./test-fake-transport"))'] }));
    assert.equal(verdict(b).pass, true, "a clean build passes (a source map naming the module through the gate's text included)");
    assert.equal(verdict(b, "present").pass, false, "--expect-present on a clean build: FAIL (not the fake app)");
    plant("server/chunks/ssr/on-demand.js", 'self.b=()=>import("./test-fake-transport");');
    assert.equal(verdict(b).pass, false, "a planted import in an on-demand server chunk: RED");
    rmSync(path.join(b, "server/chunks/ssr/on-demand.js"));
    plant("static/chunks/lazy.js", `self.c="${FAKE_MARKER}";`);
    const v = verdict(b);
    assert.equal(v.pass, false, "a planted marker chunk: RED");
    assert.match(v.line, /static\/chunks\/lazy\.js/);
    assert.equal(verdict(b, "present").pass, true, "--expect-present: the marker → PASS");
    plant("server/chunks/ssr/fake.js.map", JSON.stringify({ sourcesContent: [`export const FAKE_MARKER = "${FAKE_MARKER}";`] }));
    rmSync(path.join(b, "static/chunks/lazy.js"));
    assert.equal(verdict(b).pass, false, "a source map of the fake module itself (its marker): RED");
    rmSync(path.join(b, "server/chunks/ssr/fake.js.map"));
    assert.equal(scanBuild(b).files, 3);
    console.log("ok: build scan: canary seen, blinded → FAIL, clean → PASS, planted marker / import (on-demand) → RED, empty → FAIL, --expect-present needs the marker");
  } finally {
    rmSync(b, { recursive: true, force: true });
  }

  // ── 4. The tenant-bundle matcher ───────────────────────────────────────
  assert.deepEqual(TEST_ONLY_MARKERS, [FAKE_MARKER]);
  assert.deepEqual([...(hits(`localStorage.getItem("${FAKE_MARKER}")`) as Map<string, string[]>).keys()], [FAKE_MARKER.toLowerCase()], "the matcher reports the marker");
  assert.deepEqual([...(hits("const VOICE_TEST = 1; // a fake test") as Map<string, string[]>).keys()], [], "ordinary words are not the marker");
  console.log("ok: the tenant-bundle matcher reports the fake's marker");

  // ── 5. The harness: the flip, the options, the copy ────────────────────
  assert.ok(voiceFakeFlippedOn(gate).includes(GATE_ON_LINE) && !voiceFakeFlippedOn(gate).includes(GATE_OFF_LINE), "the flip turns the door ON");
  assert.throws(() => voiceFakeFlippedOn("nothing here"), /found 0/);
  assert.throws(() => voiceFakeFlippedOn(`${GATE_OFF_LINE}\n${GATE_OFF_LINE}`), /found 2/);
  assert.deepEqual(VOICE_FAKE_SUITES, ["tile-open", "vox-voice"]);
  const o = { standalone: true, voiceFake: true, voiceFakePort: 45991, voiceFakeBaseUrl: "", port: 45989, pgPort: 45995 };
  assert.equal(voiceFakeOptionProblem(o), null);
  assert.equal(voiceFakeOptionProblem({ ...o, voiceFake: false, voiceFakePort: 0 }), null, "neither: fine");
  assert.match(voiceFakeOptionProblem({ ...o, voiceFake: false }) ?? "", /goes with --voice-fake/);
  assert.match(voiceFakeOptionProblem({ ...o, voiceFakePort: 0 }) ?? "", /needs --voice-fake-port/);
  assert.match(voiceFakeOptionProblem({ ...o, voiceFakePort: 45989 }) ?? "", /must differ/);
  assert.match(voiceFakeOptionProblem({ ...o, engine: "webkit" }) ?? "", /Chromium only/);
  assert.match(voiceFakeOptionProblem({ ...o, passOnly: true }) ?? "", /runs alone/);
  assert.match(voiceFakeOptionProblem({ ...o, standalone: false }) ?? "", /standalone mode/);
  assert.equal(voiceFakeOptionProblem({ ...o, standalone: false, voiceFake: false, voiceFakePort: 0, voiceFakeBaseUrl: "http://localhost:1" }), null);
  assert.match(voiceFakeOptionProblem({ ...o, voiceFakeBaseUrl: "http://localhost:1" }) ?? "", /exclusive/);
  // The copy: a tiny git checkout holding the gate; the copy is flipped, the checkout untouched.
  const t = mkdtempSync(path.join(os.tmpdir(), "voice-fake-copy-"));
  try {
    const root = path.join(t, "root");
    const runDir = path.join(t, "run");
    mkdirSync(path.join(root, path.dirname(GATE_FILE)), { recursive: true });
    mkdirSync(runDir);
    writeFileSync(path.join(root, GATE_FILE), gate);
    spawnSync("git", ["init", "-q"], { cwd: root });
    const copy = makeVoiceFakeCopy(root, runDir);
    assert.equal(copy, voiceFakeCopyDir(runDir));
    assert.ok(readFileSync(path.join(copy, GATE_FILE), "utf8").includes(GATE_ON_LINE), "the copy's door is ON");
    assert.equal(readFileSync(path.join(root, GATE_FILE), "utf8"), gate, "the checkout is untouched");
    assert.throws(() => removeVoiceFakeCopy(runDir, root), /refusing/);
    assert.equal(removeVoiceFakeCopy(runDir, copy), "removed");
    assert.ok(!existsSync(copy));
    console.log("ok: harness: the flip (exactly one OFF line), the options, the copy flipped with the checkout untouched, its removal own-path only");
  } finally {
    rmSync(t, { recursive: true, force: true });
  }
}

main().then(
  () => console.log("voice-fake-gate: all checks passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
