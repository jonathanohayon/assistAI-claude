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

import { voicesFor } from "../../lib/realtime";
import { catalogueIdFor, VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { DEFAULT_VOICE_SLUG, RECOMMENDED_VOICE_SLUGS, VOICE_SLUG_GENDER, VOICE_SLUGS } from "../../lib/voice/public";
import { inboundVoiceConfigUpdates, OUTBOUND_VOICE_REFUSED, outboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { outboundVoiceRefused } from "../../components/bricks/voice/voice-ui";
import { DEFAULT_VOICE_ID, RECOMMENDED_VOICE_IDS } from "../../lib/voice/stored-defaults";
import { UNNAMED_SLUG, voiceSlug } from "../../lib/voice/voice-label";
import {
  browserOutboundAgent,
  browserVoice,
  byDisplayOrder,
  catalogueIdForSlug,
  failuresForBrowser,
  catalogueIdOfStored,
  outboundVoiceFromWire,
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
// #666 (VP): slugs are UNIQUE across ALL engines, so every slug lookup may be engine-free; and the
// supplier names too (a stored name maps to ONE voice whatever block it is in).
{
  const slugs = VOICE_CATALOGUE.map((v) => voiceSlug(v.id));
  assert.equal(new Set(slugs).size, VOICE_CATALOGUE.length, `${VOICE_CATALOGUE.length} voices, ${new Set(slugs).size} distinct slugs across every engine`);
  assert.equal(VOICE_CATALOGUE.length, 71, "the catalogue's 71 voices");
  const names = VOICE_CATALOGUE.map((v) => v.name.toLowerCase());
  assert.equal(new Set(names).size, names.length, "no supplier name shared by two engines (case folded, as the Grok lookup folds it)");
  for (const v of VOICE_CATALOGUE) {
    assert.equal(catalogueIdOfStored(v.name), v.id, `${v.engine} ${v.id}: its stored name → itself, never another block`);
    assert.equal(slugForVoice(v.name), voiceSlug(v.id), `${v.id}: the name map's slug`);
  }
  // Mutant: a POSITIONAL slug (the place within its engine's block) would collide across engines → RED.
  const positional = VOICE_CATALOGUE.map((v) => `${VOICE_CATALOGUE.filter((x) => x.engine === v.engine).indexOf(v)}`);
  assert.ok(new Set(positional).size < positional.length, "presence: a positional key collides across engines (the sensor sees it)");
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
  const users = execSync(`git grep -lE 'from "(@/lib/voice|\\.)/voice-slugs"' -- components app lib/connectors/client lib/outbound-agents lib/use-voice-label.ts || true`, { cwd: path.resolve(__dirname, "..", "..") }).toString().trim();
  // Server pages (RSC) may import it; a "use client" module never does.
  const clientUsers = users.split("\n").filter((f) => f && (f.startsWith("components/") || f.startsWith("lib/connectors/client") || /^\s*["']use client["']/.test(readFileSync(path.resolve(__dirname, "..", "..", f), "utf8"))));
  assert.deepEqual(clientUsers, [], `no client import of lib/voice/voice-slugs.ts (${clientUsers.join(", ")})`);
  // Presence control: the same grep sees the server's own imports.
  const server = execSync(`git grep -lE 'from "(@/lib/voice|\\.)/voice-slugs"' -- lib/voice || true`, { cwd: path.resolve(__dirname, "..", "..") }).toString();
  assert.match(server, /lib\/voice\/connector-voice-save\.ts/, "the grep sees a real import");
}

// The browser's constants (lib/voice/public.ts) = the stored ones (server-only), by slug.
assert.equal(DEFAULT_VOICE_SLUG, slugForVoice(DEFAULT_VOICE_ID));
assert.deepEqual([...RECOMMENDED_VOICE_SLUGS], RECOMMENDED_VOICE_IDS.map((n) => slugForVoice(n)));
assert.deepEqual([...VOICE_SLUGS], VOICE_CATALOGUE.filter((v) => v.engine === "openai").map((v) => voiceSlug(v.id)));
for (const v of VOICE_CATALOGUE.filter((x) => x.engine === "openai")) assert.equal(VOICE_SLUG_GENDER[voiceSlug(v.id)], v.gender, v.id);

// What a browser gets: the served voice and the outbound agent's voice by slug; nothing else changes.
assert.deepEqual(browserVoice({ voiceId: "coral", style: "warm" }), { voiceId: "dana", style: "warm" });
assert.deepEqual(browserVoice({ voiceId: "voice-216" }), { voiceId: "alma" });
assert.deepEqual(browserOutboundAgent({ id: "a", voice: "cedar", voiceConfig: { voiceId: "cedar" } }), { id: "a", voice: "noam", voiceConfig: { voiceId: "noam" } });

// Outbound: a slug → the stored OpenAI name; the name itself (an old tab) as is; anything else → null (400).
assert.equal(outboundVoiceFromWire("noam"), "cedar");
assert.equal(outboundVoiceFromWire("cedar"), "cedar");
assert.equal(outboundVoiceFromWire("ella"), null, "another engine's voice: the outbound columns hold OpenAI voices only");
assert.equal(outboundVoiceFromWire("nobody"), null);

// THE SAVE PATHS (pure, the routes' own functions): a slug writes the same bytes as what the browser sent before.
{
  type Engine = "openai" | "gemini" | "xai";
  const inRow = (engine: Engine | null, voice = "marin") => ({ voice, model: "gpt-realtime-2", speed: 1, realtimeProvider: engine, voiceProfile: null, noiseReductionLevel: 8, voiceConfig: null });
  const inbound = (engine: Engine | null, voiceConfig: unknown) => inboundVoiceConfigUpdates({ voiceConfig }, inRow(engine), false, voicesFor);
  const same = (a: unknown, b: unknown, what: string) => assert.equal(JSON.stringify(a), JSON.stringify(b), what);
  for (const engine of ["openai", "gemini", "xai", null] as const) {
    // A pick of another voice: before, the browser sent our id; now its slug.
    const id = engine === "gemini" ? catalogueIdFor("gemini", "Aoede")! : engine === "xai" ? catalogueIdFor("xai", "rex")! : "voice-102";
    same(inbound(engine, { voiceId: voiceSlug(id) }), inbound(engine, { voiceId: id }), `${engine}: a picked slug == its id (same updates)`);
    // The stored voice re-sent: before, the browser sent the stored name; now its slug.
    same(inbound(engine, { voiceId: "liat" }), inbound(engine, { voiceId: "marin" }), `${engine}: the stored voice's slug == the stored name`);
    const unknown = inbound(engine, { voiceId: "nobody" });
    assert.ok(unknown && "error" in unknown && unknown.error.status === 400, `${engine}: an unknown slug → 400 (${JSON.stringify(unknown)})`);
  }
  const outRow = { voice: "marin", personality: null, noiseReductionLevel: 8, voiceConfig: null };
  const outbound = (voiceConfig: unknown) => outboundVoiceConfigUpdates({ voiceConfig }, outRow, false);
  same(outbound({ voiceId: "noam" }), outbound({ voiceId: "cedar" }), "outbound: a slug == the OpenAI name the list sent before");
  const ok = outbound({ voiceId: "noam" });
  assert.ok(ok && "updates" in ok && ok.updates.voice === "cedar", "outbound: the column holds the OpenAI name, as before");
  for (const bad of ["nobody", "ella"]) {
    const r = outbound({ voiceId: bad });
    assert.ok(r && "error" in r && r.error.status === 400 && r.error.body.error === "invalid_voice_config", `outbound ${bad} → 400`);
  }
  assert.ok(outbound({ noiseReduction: 5 }) && "updates" in outbound({ noiseReduction: 5 })!, "outbound: no voiceId → untouched path");
  // VP: only a NEW invalid voice is refused; the UNCHANGED stored value always saves, written back as stored.
  const oddRow = { voice: "retired-mock-voice", personality: null, noiseReductionLevel: 8, voiceConfig: null };
  const odd = (voiceConfig: unknown) => outboundVoiceConfigUpdates({ voiceConfig }, oddRow, false);
  for (const sent of ["retired-mock-voice", "unnamed"]) {
    const r = odd({ voiceId: sent, noiseReduction: 4 });
    assert.ok(r && "updates" in r, `unchanged invalid (${sent}) + another field → saves (${JSON.stringify(r)})`);
    assert.equal(r.updates.voice, "retired-mock-voice", `unchanged invalid (${sent}): written back as stored`);
  }
  assert.ok(odd({ noiseReduction: 4 }) && "updates" in odd({ noiseReduction: 4 })!, "no voiceId: saves");
  const toBad = odd({ voiceId: "nobody" });
  assert.ok(toBad && "error" in toBad && toBad.error.status === 400, "changed to an invalid voice → 400");
  const toGood = odd({ voiceId: "noam" });
  assert.ok(toGood && "updates" in toGood && toGood.updates.voice === "cedar", "changed to a valid voice → saves");
  // The same rule on a valid stored voice: unchanged (slug or name) saves; a new invalid one → 400.
  assert.ok("updates" in outbound({ voiceId: "liat" })!, "the stored voice's slug: saves");
  // Mutant: a rule that refuses every invalid value (stored included) would refuse the unchanged one.
  const strict = (sent: string) => (outboundVoiceFromWire(sent) === null ? 400 : 200);
  assert.equal(strict("retired-mock-voice"), 400, "presence: the strict rule WOULD refuse it");
}

// The 400 reaches the outbound form as READABLE copy (fr / en / he), never silent nor the generic line.
{
  assert.equal(outboundVoiceRefused(400, OUTBOUND_VOICE_REFUSED), true, "the server's refusal is recognised");
  assert.equal(outboundVoiceRefused(400, { error: "invalid_voice_config", fields: ["voice.style: bad"] }), false);
  assert.equal(outboundVoiceRefused(500, OUTBOUND_VOICE_REFUSED), false);
  assert.equal(outboundVoiceRefused(400, null), false);
  const ws = readFileSync(path.resolve(__dirname, "..", "..", "app/[locale]/dashboard/campaigns/agents/agents-workspace.tsx"), "utf8");
  assert.match(ws, /if \(outboundVoiceRefused\(res\.status, refusal\)\) \{\s*setError\(tVoice\("voiceRefused"\)\);\s*return;/, "the form shows the voice line (setError → the editor's error line)");
  assert.ok(ws.indexOf("outboundVoiceRefused(res.status") < ws.indexOf('throw new Error("save")'), "before the generic failure");
  for (const l of ["fr", "en", "he"]) {
    const m = JSON.parse(readFileSync(path.resolve(__dirname, "..", "..", `messages/${l}.json`), "utf8")) as { VoiceBrick: { voiceRefused?: string }; DashboardCampaigns: { createAgentError: string } };
    assert.ok(m.VoiceBrick.voiceRefused && m.VoiceBrick.voiceRefused.length > 20, `${l}: VoiceBrick.voiceRefused`);
    assert.notEqual(m.VoiceBrick.voiceRefused, m.DashboardCampaigns.createAgentError, `${l}: not the generic line`);
  }
}
{
}

// THE CLIENT GRAPH (#666): no module a client file can reach (every "use client" file under
// components / app / lib and everything it imports, static or dynamic, type imports excepted)
// is one of the server-only modules that hold supplier voice names or map them.
{
  const ROOT = path.resolve(__dirname, "..", "..");
  const SERVER_ONLY = ["lib/voice/stored-voice-names.ts", "lib/voice/supplier-voices.json", "lib/voice/catalogue.ts", "lib/voice/voice-slugs.ts", "lib/voice/stored-defaults.ts", "lib/voice/default-sample-plan.ts", "lib/voice/samples.ts"];
  const graph = (entries: string[]) => {
    const resolve = (from: string, spec: string): string | null => {
      const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(path.join(ROOT, from)), spec) : null;
      if (!base) return null;
      for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx", ".json"]) {
        try {
          if (readFileSync(base + ext) && !base.endsWith("/") ) return path.relative(ROOT, base + ext);
        } catch {
          // not this extension
        }
      }
      return null;
    };
    const deps = (f: string): string[] => {
      if (f.endsWith(".json")) return [];
      const src = readFileSync(path.join(ROOT, f), "utf8").replace(/\/\/.*$/gm, "");
      const specs: string[] = [];
      for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(type\s+)?[^;]*?from\s+["']([^"']+)["']/g)) if (!m[1]) specs.push(m[2]);
      for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) specs.push(m[1]);
      for (const m of src.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g)) specs.push(m[1]);
      return specs.map((d) => resolve(f, d)).filter((x): x is string => !!x);
    };
    const by = new Map<string, string | null>();
    const queue: [string, string | null][] = entries.map((f) => [f, null]);
    while (queue.length) {
      const [f, from] = queue.shift()!;
      if (by.has(f)) continue;
      by.set(f, from);
      for (const d of deps(f)) if (!by.has(d)) queue.push([d, f]);
    }
    return by;
  };
  const chain = (by: Map<string, string | null>, f: string) => {
    const out = [f];
    for (let c = by.get(f); c; c = by.get(c)) out.push(c);
    return out.reverse().join(" → ");
  };
  const all = execSync("git ls-files components app lib", { cwd: ROOT }).toString().trim().split("\n").filter((f) => /\.(ts|tsx)$/.test(f));
  const clients = all.filter((f) => /^\s*["']use client["']/.test(readFileSync(path.join(ROOT, f), "utf8")));
  const by = graph(clients);
  assert.ok(clients.length > 50 && by.size > clients.length, `the graph walks the client modules (${clients.length} entries, ${by.size} reachable)`);
  for (const bad of SERVER_ONLY) assert.ok(!by.has(bad), `a client module reaches ${bad}: ${by.has(bad) ? chain(by, bad) : ""}`);
  // Presence control: from a server module the same walker DOES reach them.
  const server = graph(["lib/voice/connector-voice-save.ts"]);
  assert.ok(server.has("lib/voice/voice-slugs.ts") && server.has("lib/voice/stored-voice-names.ts"), "presence: the walker sees a real import chain");
}

// The admin's sample-failure line (VP): the SERVER sends OUR name; « Voix personnalisée » only for a value no catalogue voice matches.
{
  const f = (voiceId: string) => ({ voiceId, style: "warm", language: "fr", error: "mock render error" });
  const out = failuresForBrowser([f("cedar"), f("voice-206"), f("retired-mock-voice")]);
  assert.deepEqual(out.map((x) => [x.voiceId, x.label]), [["noam", "Noam"], ["mila", "Mila"], ["unnamed", null]]);
  const problem = (rows: { voiceId: string; label: string | null }[]) => {
    const body = JSON.stringify(rows);
    return /voice-\d{3}|"(?:marin|cedar|coral|ballad|sage|ash|retired-mock-voice)"/.test(body) ? `a store key in the browser body: ${body}` : null;
  };
  assert.equal(problem(out), null, "no store key reaches the browser");
  // Mutants: a pass-through label (the key itself) and a pass-through voiceId → RED.
  assert.ok(problem(out.map((x, i) => (i === 0 ? { ...x, label: "cedar" } : x))), "RED: the key as the label");
  assert.ok(problem(out.map((x, i) => (i === 0 ? { ...x, voiceId: "cedar" } : x))), "RED: the key as the id");
  assert.notEqual(failuresForBrowser([f("retired-mock-voice")])[0].label, "Noam", "an unmapped value never borrows a name");
  // The route sends THESE, and the line shows the server's label, else the copy « Voix personnalisée ».
  const route = readFileSync(path.resolve(__dirname, "..", "..", "app/api/admin/voice-samples/generate/route.ts"), "utf8");
  assert.equal((route.match(/NextResponse\.json\(forBrowser\(await generateMissing(?:Engine)?Samples\(/g) ?? []).length, 2, "both engine paths go through failuresForBrowser");
  // The line: reception's described admin fields (reception-admin-fields.ts; VoiceAdminFields before the voice module).
  const admin = readFileSync(path.resolve(__dirname, "..", "..", "components/bricks/voice/reception-admin-fields.ts"), "utf8");
  assert.match(admin, /text: `\$\{fl\.label \?\? tVoices\("custom"\)\} · /, "the line: the server's label, else « Voix personnalisée »");
  assert.doesNotMatch(admin, /voiceLabel\(f\.voiceId\)|useVoiceLabel/, "mutant: no client-side labelling of a key");
}

console.log("ALL VOICE-SLUGS TESTS PASSED");
