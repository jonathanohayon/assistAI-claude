// « Écouter » sample player: one live Audio at most, a click counts from the click.
// Run with:  npx tsx scripts/tests/voice-module-sample-player.test.ts
//
// Each scenario runs on the real module, then on mutated copies of it: every
// mutant must turn at least one scenario RED (the scenarios can see the bug).

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { createSamplePlayer as CreateSamplePlayer } from "../../components/voice-module/sample-player";

type Create = typeof CreateSamplePlayer;

/** A fake Audio whose play() settles only when the test says so. */
class FakeAudio {
  src: string;
  onended: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event | string) => unknown) | null = null;
  /** True while sound would come out. */
  playing = false;
  pauses = 0;
  private settle: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  constructor(src: string) {
    this.src = src;
  }
  play(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
  }
  pause(): void {
    this.pauses++;
    this.playing = false;
  }
  /** The media starts (adversarial: even after a pause, as a late resolution could). */
  async start(): Promise<void> {
    this.playing = true;
    this.settle?.resolve();
    await flush();
  }
  async refuse(): Promise<void> {
    this.settle?.reject(new Error("NotAllowedError"));
    await flush();
  }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function harness(create: Create) {
  const made: FakeAudio[] = [];
  const states: (string | null)[] = [];
  const missing: string[] = [];
  const player = create<FakeAudio>({ onChange: (s) => states.push(s), onMissing: (s) => missing.push(s) });
  const click = (sample: string) =>
    player.toggle(sample, () => {
      const a = new FakeAudio(sample);
      made.push(a);
      return a;
    });
  const shown = () => (states.length ? states[states.length - 1] : null);
  const audible = () => made.filter((a) => a.playing).length;
  return { player, made, states, missing, click, shown, audible };
}

type Scenario = { name: string; run: (create: Create) => Promise<void> };

const SCENARIOS: Scenario[] = [
  {
    name: "click, then click before play() resolves: stopped, one Audio ever, its late resolution ignored",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      assert.equal(h.shown(), "s1", "the click shows « playing » at once");
      h.click("s1");
      assert.equal(h.shown(), null, "a click while pending counts as stop");
      assert.equal(h.made.length, 1, "no second Audio");
      assert.equal(h.made[0].src, "", "the stopped Audio is released");
      await h.made[0].start();
      assert.equal(h.audible(), 0, "the late resolution is paused again");
      assert.equal(h.shown(), null, "the late resolution does not flip the button back");
      assert.equal(h.player.current(), null);
    },
  },
  {
    name: "click, resolve, click: stopped",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      await h.made[0].start();
      assert.equal(h.audible(), 1);
      assert.equal(h.shown(), "s1");
      h.click("s1");
      assert.equal(h.audible(), 0);
      assert.equal(h.shown(), null);
      assert.equal(h.made.length, 1);
      assert.equal(h.player.current(), null);
    },
  },
  {
    name: "a refused play() returns to idle, and the next click plays again",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      await h.made[0].refuse();
      assert.equal(h.shown(), null);
      assert.equal(h.player.current(), null);
      assert.equal(h.made[0].src, "", "the refused Audio is released");
      assert.deepEqual(h.missing, [], "a refusal is not a missing sample");
      h.click("s1");
      assert.equal(h.made.length, 2, "the next click is a play, not a stop");
      assert.equal(h.shown(), "s1");
    },
  },
  {
    name: "another sample while one plays: the previous Audio is paused and released",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      await h.made[0].start();
      h.click("s2");
      assert.equal(h.made.length, 2);
      assert.equal(h.made[0].playing, false, "the previous Audio is paused");
      assert.equal(h.made[0].src, "", "the previous Audio is released");
      assert.equal(h.made[0].onended, null, "its handlers are off");
      await h.made[1].start();
      assert.equal(h.audible(), 1, "exactly one voice");
      assert.equal(h.player.current(), h.made[1]);
      assert.equal(h.shown(), "s2");
    },
  },
  {
    name: "ended and error: idle; an error marks the sample missing",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      await h.made[0].start();
      h.made[0].onended?.(new Event("ended"));
      assert.equal(h.shown(), null);
      assert.equal(h.player.current(), null);
      h.click("s1");
      h.made[1].onerror?.(new Event("error"));
      assert.equal(h.shown(), null);
      assert.deepEqual(h.missing, ["s1"]);
    },
  },
  {
    name: "stop() (sample changed / unmount) releases the live Audio",
    run: async (create) => {
      const h = harness(create);
      h.click("s1");
      await h.made[0].start();
      h.player.stop();
      assert.equal(h.audible(), 0);
      assert.equal(h.shown(), null);
      assert.equal(h.player.current(), null);
    },
  },
];

const SOURCE = "components/voice-module/sample-player.ts"; // npm test runs from the repo root

/** Mutants: each replacement must apply, and the result must fail a scenario. */
const MUTANTS: { name: string; edits: [string, string][] }[] = [
  {
    name: "the old rule: « playing » only once play() resolves",
    edits: [
      ["report(sample); // pending counts as playing", ""],
      ["if (!mine()) a.pause(); // superseded or stopped while pending", "if (!mine()) a.pause();\n        else report(sample);"],
    ],
  },
  {
    name: "no pause of the previous Audio before a new one",
    edits: [["    if (live) {\n      release(live.audio);\n      live = null;\n    }\n", ""]],
  },
  {
    name: "a superseded resolution is not paused",
    edits: [["if (!mine()) a.pause(); // superseded or stopped while pending", ""]],
  },
];

async function runAll(create: Create): Promise<{ name: string; error?: unknown }[]> {
  const out: { name: string; error?: unknown }[] = [];
  for (const s of SCENARIOS) {
    try {
      await s.run(create);
      out.push({ name: s.name });
    } catch (error) {
      out.push({ name: s.name, error });
    }
  }
  return out;
}

async function main() {
  const real = (await import("../../components/voice-module/sample-player")).createSamplePlayer;
  const results = await runAll(real);
  for (const r of results) {
    if (r.error) {
      console.error(`✗ ${r.name}`);
      throw r.error;
    }
    console.log(`✓ ${r.name}`);
  }

  // previewRate (the module's prop): both rates set, the pitch kept; a bad rate plays at 1.
  const { applyPreviewRate } = await import("../../components/voice-module/sample-player");
  const a = { playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: false };
  applyPreviewRate(a, 1.25);
  assert.deepEqual(a, { playbackRate: 1.25, defaultPlaybackRate: 1.25, preservesPitch: true, webkitPreservesPitch: true });
  for (const bad of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const b = { playbackRate: 2, defaultPlaybackRate: 2 };
    applyPreviewRate(b, bad);
    assert.equal(b.playbackRate, 1, `rate ${bad} plays at 1`);
    assert.equal(b.defaultPlaybackRate, 1, `rate ${bad}: default rate 1`);
  }
  console.log("✓ applyPreviewRate: the rate on both fields, pitch kept, a bad rate → 1");

  const src = readFileSync(SOURCE, "utf8");
  const dir = mkdtempSync(join(tmpdir(), "sample-player-mutant-"));
  try {
    for (const [i, m] of MUTANTS.entries()) {
      let text = src;
      for (const [from, to] of m.edits) {
        assert.ok(text.includes(from), `mutant « ${m.name} »: the edit applies (${JSON.stringify(from.slice(0, 40))})`);
        text = text.replace(from, to);
      }
      const file = join(dir, `mutant-${i}.ts`);
      writeFileSync(file, text);
      const mod = (await import(pathToFileURL(file).href)) as { createSamplePlayer: Create };
      const red = (await runAll(mod.createSamplePlayer)).filter((r) => r.error);
      assert.ok(red.length > 0, `mutant « ${m.name} » must turn a scenario RED`);
      console.log(`✓ mutant « ${m.name} » → RED (${red.map((r) => r.name).join("; ")})`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("\nvoice-module-sample-player: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
