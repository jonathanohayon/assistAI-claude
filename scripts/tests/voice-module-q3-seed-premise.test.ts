// Q3 (VP 17/12, item 7): the PREMISE of suite 96 section 10, pinned so the browser check can't run empty again.
// The browser seed (scripts/tests/browser/fixtures/seed.sql) opens warmth + emotion on OpenAI only
// (app_settings 'voice_style_opened_v1'). Asserted, through the real functions:
//   - the seed row is exactly that set, and it normalises (lib/voice/style-opened-policy.ts normalizeStyleOpened);
//   - the offered engine options (lib/voice/engine-choice.ts offeredEnginePairs) include OpenAI AND another engine;
//   - for a tenant, ui-core styleControls shows warmth + emotion on OpenAI and NOT on every other offered engine;
//   - so vox's adapter (voxEngineHidden) names them hidden on such an option while « auto » (OpenAI) shows them.
// PRESENCE: with the switch closed ({}), no offered engine shows them (the sensor that would let section 10 run
// empty) and with it opened everywhere none hides them.
// Run with:  npx tsx scripts/tests/voice-module-q3-seed-premise.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { styleControls } from "tamara-voice/ui-core/voice-style";

import { offeredEnginePairs } from "../../lib/voice/engine-choice";
import { normalizeStyleOpened, type OpenedStyles } from "../../lib/voice/style-opened-policy";

const ROOT = new URL("../../", import.meta.url).pathname;
const seed = readFileSync(join(ROOT, "scripts/tests/browser/fixtures/seed.sql"), "utf8");
const m = /insert into app_settings \(key, value\) values \('voice_style_opened_v1', '([^']+)'\)/.exec(seed);
assert.ok(m, "the browser seed sets voice_style_opened_v1");
const opened = normalizeStyleOpened(JSON.parse(m[1])) as OpenedStyles;
assert.deepEqual(opened, { openai: ["warmth", "emotion"] }, "the seed opens warmth + emotion on OpenAI only");

const keys = (engine: string, o: OpenedStyles) => styleControls(engine as never, "tenant", o).map((c: { key: string }) => c.key);
const engines = [...new Set(offeredEnginePairs().map((p) => p.engine))];
assert.ok(engines.includes("openai") && engines.some((e) => e !== "openai"), `the offered options span OpenAI and another engine (${engines.join(", ")})`);
assert.ok(keys("openai", opened).includes("warmth") && keys("openai", opened).includes("emotion"), "OpenAI shows warmth + emotion");
const hiding = engines.filter((e) => e !== "openai" && !keys(e, opened).includes("warmth") && !keys(e, opened).includes("emotion"));
assert.deepEqual(hiding, engines.filter((e) => e !== "openai"), `every other offered engine hides them (${hiding.join(", ")})`);
console.log(`  ✓ seed: warmth + emotion shown on openai, hidden on ${hiding.join(", ")} (suite 96 section 10 has a real case)`);

// Presence: the sensor that would let section 10 run empty.
assert.ok(engines.every((e) => !keys(e, {}).includes("warmth")), "presence: closed ({}) → no engine shows warmth (no case)");
const all = Object.fromEntries(engines.map((e) => [e, ["warmth", "emotion"]])) as OpenedStyles;
assert.ok(engines.every((e) => keys(e, all).includes("warmth")), "presence: opened everywhere → none hides it (no case)");
console.log("  ✓ presence: closed or opened-everywhere → no hiding option (what the seed rules out)");
console.log("\nvoice-module-q3-seed-premise: all passed");
