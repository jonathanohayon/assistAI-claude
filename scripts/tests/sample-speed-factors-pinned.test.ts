// The « Écouter » preview divides the call's speed by the speed the played
// sample was RENDERED at. That speed is not stored per sample row: it is read
// from the render's own options (sampleRendering, lib/voice/samples-store.ts),
// i.e. from today's code constants. A stored row rendered before a factor
// change would then carry the wrong divisor. This guard pins every style's
// rendered speed, so changing one fails here with the way out.
import assert from "node:assert/strict";
import { sampleRendering } from "../../lib/voice/samples-store";
import { VOICE_STYLE_PRESETS } from "../../lib/voice/contract";

const PINNED: Record<string, number> = { warm: 1, professional: 1, calm: 0.92, dynamic: 1.08 };
const WAY_OUT = "re-render the samples or store the speed per row";

/** The problems for one style's rendered speed vs its pinned value. */
function check(style: string, rendered: number | undefined): string[] {
  const speed = rendered ?? 1;
  if (!(style in PINNED)) return [`style « ${style} » has no pinned sample speed (${speed}): pin it here; ${WAY_OUT}`];
  return speed === PINNED[style] ? [] : [`style « ${style} »: samples render at ${speed}, pinned ${PINNED[style]}: ${WAY_OUT}`];
}

let checks = 0;

// Presence first: the checker must see a changed factor, an unknown style.
assert.match(check("calm", 0.9).join(), /re-render the samples or store the speed per row/, "probe: a changed factor must be reported");
assert.equal(check("dynamic", 1.08).length, 0, "probe: the pinned value passes");
assert.equal(check("whisper", undefined).length, 1, "probe: an unpinned style is reported");
checks += 3;

// Every style, through the real render path (language irrelevant to speed; checked on all three).
const styles = Object.keys(VOICE_STYLE_PRESETS);
assert.deepEqual([...styles].sort(), Object.keys(PINNED).sort(), `the styles changed (${styles.join(", ")}): pin each one; ${WAY_OUT}`);
checks++;
const problems: string[] = [];
for (const style of styles) {
  for (const language of ["fr", "he", "en"] as const) {
    const r = sampleRendering({ voiceId: "alloy", style, language } as Parameters<typeof sampleRendering>[0]);
    problems.push(...check(style, r.speed));
    checks++;
  }
}
assert.deepEqual([...new Set(problems)], [], problems.join("\n"));

console.log(`sample-speed-factors-pinned: all ${checks} checks passed`);
