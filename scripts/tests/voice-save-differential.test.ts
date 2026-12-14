// The #666 main-vs-branch differential's comparator (scripts/voice-save-differential.mjs): byte
// for byte per case; a filled / changed field, a missing or extra case → a divergence. The full
// run (it checks origin/main out) is the script itself; this only pins its sensor. Mock values.
// Run with:  npx tsx scripts/tests/voice-save-differential.test.ts
import assert from "node:assert/strict";

import { divergences } from "../voice-save-differential.mjs";

const row = { voice: "coral", voiceConfig: null, voiceProfile: null };
const same = { "reception openai | voice_config NULL | another field only": row };
assert.deepEqual(divergences(same, structuredClone(same)), [], "identical runs: no divergence");
// Mutants: a NULL contract filled on one side; another field; a case missing on one side.
assert.equal(divergences(same, { "reception openai | voice_config NULL | another field only": { ...row, voiceConfig: { voiceId: "coral" } } }).length, 1, "a fill → RED");
assert.equal(divergences(same, { "reception openai | voice_config NULL | another field only": { ...row, voice: "marin" } }).length, 1, "another voice → RED");
assert.equal(divergences(same, {}).length, 1, "a case missing → RED");
assert.equal(divergences(same, { ...same, extra: row }).length, 1, "an extra case → RED");
console.log("ALL VOICE-SAVE-DIFFERENTIAL TESTS PASSED");
