// Voice slugs on the wire (issue #666): lib/voice/voice-slugs.ts. A browser
// names a voice by its name slug; the server maps it back to what it took
// before (our catalogue id, or the stored value itself), keeps taking the old
// ids for one release, and lets an unknown value through unchanged so the
// existing checks refuse it (400). Pure; mock values only.
// Run with:  npx tsx scripts/tests/voice-slugs.test.ts

import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { UNNAMED_SLUG, voiceSlug } from "../../lib/voice/voice-label";
import {
  byDisplayOrder,
  catalogueIdForSlug,
  catalogueIdOfStored,
  sampleStoreKeyForSlug,
  slugForSampleKey,
  slugForVoice,
  slugOption,
  voiceIdFromWire,
  withWireVoiceId,
} from "../../lib/voice/voice-slugs";
import { SUPPLIER_VOICE_NAMES } from "../tenant-bundle-match.mjs";

// One slug per catalogue voice, both ways; no slug is a supplier voice name or one of our ids.
for (const v of VOICE_CATALOGUE) {
  const slug = voiceSlug(v.id);
  assert.equal(catalogueIdForSlug(slug), v.id, `${v.id}: slug → id`);
  assert.equal(slugForVoice(v.id), slug, `${v.id}: id → slug`);
  assert.equal(slugForVoice(v.name), slug, `${v.id}: its supplier voice name → the same slug`);
  assert.ok(!(SUPPLIER_VOICE_NAMES as string[]).some((n) => n.toLowerCase() === slug), `${slug}: not a supplier voice name`);
  assert.ok(!/^voice-/.test(slug));
}
assert.equal(catalogueIdForSlug("marin"), null, "a supplier name is not a slug");
assert.equal(catalogueIdForSlug("voice-101"), null, "our id is not a slug");
assert.equal(catalogueIdForSlug(42), null);
assert.equal(slugForVoice("not-a-voice"), UNNAMED_SLUG, "a stored voice we cannot name");
assert.equal(slugForVoice(null), null);
assert.equal(catalogueIdOfStored("Kore"), "voice-216", "a Gemini voice name");
assert.equal(catalogueIdOfStored("eve"), "voice-309", "a Grok voice name");
assert.deepEqual(slugOption("voice-101"), { slug: "liat", label: "Liat" });
assert.deepEqual(byDisplayOrder([{ id: "voice-103" }, { id: "voice-101" }, { id: "voice-102" }]).map((o) => o.id), ["voice-101", "voice-102", "voice-103"]);

// Inward: a slug → our id; the stored value itself when the slug names it (the stored bytes keep their form).
assert.equal(voiceIdFromWire("liat"), "voice-101");
assert.equal(voiceIdFromWire("ella"), "voice-309");
assert.equal(voiceIdFromWire("liat", "marin"), "marin", "the slug of the stored OpenAI voice → the stored name, as before");
assert.equal(voiceIdFromWire("liat", "voice-101"), "voice-101");
assert.equal(voiceIdFromWire("noam", "marin"), "voice-102", "another voice → its id (what the picker sent before #666)");
assert.equal(voiceIdFromWire(UNNAMED_SLUG, "custom-voice"), "custom-voice", "a stored voice we cannot name comes back as stored");
assert.equal(voiceIdFromWire(UNNAMED_SLUG), UNNAMED_SLUG, "no stored voice: unknown, refused downstream");
// Compatibility (one release, #666): the old id / the stored name are taken unchanged.
assert.equal(voiceIdFromWire("voice-102"), "voice-102", "an old tab's id");
assert.equal(voiceIdFromWire("marin"), "marin", "an old tab's stored name");
// Unknown → unchanged (the route's own check answers 400, as for an unknown id).
assert.equal(voiceIdFromWire("nobody"), "nobody");
// withWireVoiceId: only voiceId, only a string.
assert.deepEqual(withWireVoiceId({ voiceId: "dana", style: { speed: 1 } }), { voiceId: "voice-112", style: { speed: 1 } });
assert.deepEqual(withWireVoiceId({ style: { speed: 1 } }), { style: { speed: 1 } });
assert.deepEqual(withWireVoiceId({ voiceId: 3 }), { voiceId: 3 });
assert.equal(withWireVoiceId(null), null);

// Samples: the URL's slug → the store key (OpenAI recordings by name, the others by our id) and back.
assert.equal(sampleStoreKeyForSlug("liat"), "marin");
assert.equal(sampleStoreKeyForSlug("ella"), "voice-309");
assert.equal(sampleStoreKeyForSlug("alma"), "voice-216");
assert.equal(sampleStoreKeyForSlug("marin"), null, "an old URL's name is not a slug: the route falls back to it (one release)");
assert.equal(slugForSampleKey("marin"), "liat");
assert.equal(slugForSampleKey("voice-309"), "ella");

// The audio route maps the slug and keeps the old URLs for one release, with the removal noted (#666).
{
  const route = readFileSync(path.resolve(__dirname, "..", "..", "app/api/voice/samples/[voiceId]/[style]/[language]/route.ts"), "utf8");
  assert.match(route, /sampleStoreKeyForSlug\(wire\) \?\? wire/, "slug first, the old key as is");
  assert.match(route, /COMPATIBILITY \(one release, issue #666\)/, "the fallback says when it goes");
}
// Server-only: no page or client module imports the mapping (it reads the catalogue's supplier names).
{
  const users = execSync(`git grep -lE 'from "(@/lib/voice|\\.)/voice-slugs"' -- components 'app/**/*.tsx' lib/connectors/client || true`, { cwd: path.resolve(__dirname, "..", "..") }).toString().trim();
  assert.equal(users, "", `no client import of lib/voice/voice-slugs.ts (${users})`);
  // Presence control: the same grep sees the server's own imports.
  const server = execSync(`git grep -lE 'from "(@/lib/voice|\\.)/voice-slugs"' -- lib/voice || true`, { cwd: path.resolve(__dirname, "..", "..") }).toString();
  assert.match(server, /lib\/voice\/connector-voice-save\.ts/, "the grep sees a real import");
}

console.log("ALL VOICE-SLUGS TESTS PASSED");
