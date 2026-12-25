// The tenant-bundle matcher: real supplier and tool names are caught,
// per-request base64 noise is not. Mock strings only.
// Run with:  npx tsx scripts/tests/tenant-bundle-match.test.ts

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { anonymousDemoInstructions } from "../../lib/demo-instructions";
import { REALTIME_INSTRUCTIONS } from "../../lib/realtime";
import { ADMIN_ONLY_MARKERS, buildBound, buildValueRails, hits, RAIL_WORDS, stripBuildValues, stripRequestIds, SUPPLIERS, INSTRUCTION_MARKERS, inBase64Run, inBase64UrlRun, inlinePayload, inlinePayloadHits, payloadVoiceNamesExempt, rscHits, SUPPLIER_VOICE_NAMES, VOICE_NAME_EXEMPTIONS, exemptionProblems } from "../tenant-bundle-match.mjs";
import { VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { VOICE_IDS } from "../../lib/voice/stored-voice-names";
import SUPPLIER_VOICES from "../../lib/voice/supplier-voices.json";

const found = (text: string) => [...(hits(text) as Map<string, string[]>).keys()];

// Supplier names, anywhere.
assert.deepEqual(found("const c=useOpenaiRealtimeCatalog();"), ["openai", "realtime"]);
assert.deepEqual(found('fetch("/api/realtime/catalog/models/openai/list/all")'), ["realtime", "openai"]);
// The suppliers added with the telephony/media/hosting sweep.
assert.deepEqual(found("vos numéros Twilio libérés"), ["twilio"]);
assert.deepEqual(found('makeMessageType("livekit.MetricsBatch")'), ["livekit"]);
assert.deepEqual(found("Configurez TWILIO_WHATSAPP_FROM côté Railway"), ["twilio", "railway"]);
assert.deepEqual(found("via ai-coustics Quail"), ["ai-coustics"]);
assert.deepEqual(found("ElevenLabs, Anthropic, Deepgram, Cartesia"), ["elevenlabs", "anthropic", "deepgram", "cartesia"]);
// Google the integration is tenant-facing; Google's model names are not.
assert.deepEqual(found("Connecter Google Calendar · Google Sheets"), []);
assert.deepEqual(found('{"model":"gemini-2.5-flash"}'), ["gemini"]);
// Model ids without a supplier word in them.
assert.deepEqual(found('model:"gpt-4o-mini"'), ["gpt-4"]);
assert.deepEqual(found("chatgpt-like wording, gpt alone"), [], "gpt- only as the start of a word");
// Ordinary words that start with a supplier name.
assert.deepEqual(found('className:"recharts-cartesian-grid-bg"'), [], "cartesian is not Cartesia");
assert.deepEqual(found("Jean-Claude a rappelé · Resend code"), [], "first names and copy");
// Technical tool names, as whole words.
assert.deepEqual(found('{"name":"book_appointment"}'), ["book_appointment"]);
assert.deepEqual(found("call transfer_call then end_call"), ["transfer_call", "end_call"]);
assert.deepEqual(found("rebook_appointments_count"), [], "not a whole word");
// Instruction text: marker phrases of the demo prompt, any case, anywhere.
assert.deepEqual(found('let i=`Tu es un assistant vocal intelligent et chaleureux pour`'), ["intelligent et chaleureux"]);
assert.deepEqual(found("ACCUEILLE PROACTIVEMENT l'appelant"), ["accueille proactivement"]);
// Every marker really is in the prompt it stands for (else it guards nothing),
// and every demo prompt the server builds carries at least two of them.
const prompts = [REALTIME_INSTRUCTIONS, ...["fr", "en", "he"].map((l) => anonymousDemoInstructions(l))];
for (const m of INSTRUCTION_MARKERS as string[]) {
  assert.ok(prompts.some((p) => p.toLowerCase().includes(m.toLowerCase())), `marker not in any prompt: ${m}`);
}
for (const p of prompts) assert.ok(found(p).filter((k) => k.includes(" ")).length >= 2, "demo prompt caught by markers");
// The style switch is admin-only: its names and the admin form's copy (the
// last flip shows the admin's e-mail) are caught in a tenant chunk.
assert.deepEqual(found('fetch("/api/admin/voice-style-opened",{method:"PUT"})'), ["voice-style-opened"]);
assert.deepEqual(found('event:"voice_style_opened_changed"'), ["voice_style_opened"]);
assert.deepEqual(found('k="voice_style_opened_v1"'), ["voice_style_opened"]);
assert.deepEqual(found('"Dernier changement : ","ouvert aux clients"'), ["dernier changement", "ouvert aux clients"]);
assert.deepEqual(found("Votre voix · chaleur et expressivité"), [], "tenant style copy is not the admin form");
assert.equal((ADMIN_ONLY_MARKERS as string[]).length, 4);
// Marketing copy about the product is not instruction text.
assert.deepEqual(found("Tamara accueille vos clients, chaleureuse et concise, 24h/24"), []);
// Plain words in copy are fine.
assert.deepEqual(found("Prendre des rendez-vous · Transférer à une personne"), []);
// Per-request base64 noise is skipped; a chunk path never is.
const blob = "e9aGnhKzjzrdUzbLsv0Ea9ZFsLx/UqxaiMcjn1TE+tICuJzrx9n5U7Tq6+JpgOG";
assert.equal(inBase64Run(blob, blob.indexOf("xai"), 3), true);
assert.deepEqual(found(blob), []);
// A new supplier name inside base64 noise is skipped too.
const blob2 = "Qm9vdHN0cmFwKzEyMw/x9TwilioKp3RzZ+aGVsbG8gd29ybGQ1NjczNDU2Nzg";
assert.equal(inBase64Run(blob2, blob2.indexOf("Twilio"), 6), true);
assert.deepEqual(found(blob2), []);
assert.deepEqual(found("/_next/static/chunks/app/openai-abc123DEF456ghi789.js"), ["openai"]);

// base64url tokens (no "+" or "/"): the settings-page flake, and what must still be caught.
{
  const tok = "q7ffBMHnmJYGmdVZM4IBdcs3xTeA6OxAiOLnwd7L79P0nhgl1K5PBK26GSotf5Z";
  assert.equal(inBase64UrlRun(tok, tok.toLowerCase().indexOf("xai"), 3), true, "random base64url token skipped");
  assert.equal(hits(`<div data-t="${tok}">`).size, 0, "no hit inside the token");
  // Still caught: names in words, env-like identifiers, URLs, short runs.
  for (const real of ["provider: xai", "XAI_API_KEY", "process.env.XAI_API_KEY", "/api/xai/v1", "grok via xAI", "x_xai_realtime_provider_config_value_for_the_agent_2024"]) {
    assert.ok(hits(real).size > 0, `still caught: ${real}`);
  }
}

// The id Next gives each request, written as two neighbouring keys « <id>v » / « <id>m »: only that pair is let through.
{
  const head = (v: string, m = v, more = "") => `0:{"h":{"r":["$","$1","h",{"children":[null,["$","$L11","${v}v",{"children":"$L12"}],["$","$L13","${m}m",{"children":[["$","div",null,{"hidden":true}]]${more}}]]}]}}`;
  // The strings that failed: 25/12 (one digit, the old rule missed it) and #750's of 15/12.
  const FAILED = ["Dnsk3LrjdxVHYbvAbXAiy", "XAIpIkCe12vaYnh-Fte4i"];
  for (const id of FAILED) {
    assert.equal(id.length, 21);
    assert.equal(rscHits(head(id)).size, 0, `the request's id is not a name: ${id}`);
    assert.equal(stripRequestIds(head(id)), head("#".repeat(21)), "its 21 characters are blanked in both keys, nothing else");
  }
  const id = FAILED[0]!, other = "aB3dE5gH7jK9mN1pQ3sT5";
  // Every supplier is still caught in page text, in a script, in an attribute, and right next to the id.
  for (const name of SUPPLIERS) {
    for (const [where, planted] of [
      ["page text", `${head(id)}\n5:["$","p",null,{"children":"by ${name}"}]`],
      ["a script", `${head(id)}\n5:["$","script",null,{"children":"var a=${name}Mode"}]`],
      ["an attribute", `${head(id)}\n5:["$","div",null,{"data-engine":"${name}"}]`],
      ["the element right after the id", head(id, id, `,"title":"${name}"`)],
      ["glued before the id", head(`${name}${id}`)],
      ["glued after the id", head(`${id}${name}`)],
    ] as const) assert.ok(rscHits(planted).has(`rsc ${name}`), `${name}, ${where}: still caught`);
    assert.ok(hits(`<p title="${name}">${id}v</p>`).has(name), `${name}, an HTML attribute next to the id: still caught`);
    assert.ok(hits(`<script>var k="${id}v",e="${name}"</script>`).has(name), `${name}, a script next to the id: still caught`);
  }
  // The same letters anywhere but in the pair are caught: nothing is let through for looking random.
  for (const [why, text] of [
    ["a lone key", `["$","$L11","${id}v",{"children":"$L12"}]`],
    ["two different ids", head(id, other)],
    ["the first key only is another id", head(other, id)],
    ["the two keys swapped", head(id).replace(`${id}v`, "_").replace(`${id}m`, `${id}v`).replace('"_"', `"${id}m"`)],
    ["page text", `["$","p",null,{"children":"${id}v"}]`],
    ["the pair and one more copy", `${head(id)}\n5:["$","p",null,{"children":"${id}"}]`],
    ["a real key", '["$","$L11","engine-xai",{"children":"x"}]'],
    ["a longer key", head(`${id}a`)],
  ] as const) assert.ok(rscHits(text).has("rsc xai"), `still caught: ${why}`);
  // Only in the fetched payload, where Next writes it: a page's HTML gets no such exception.
  assert.ok(hits(head(id)).has("xai"), "the pair in HTML: still caught");
}

// Supplier VOICE names (the catalogue's one list): only as an exact JS string
// literal in a chunk, never loose in prose (many are ordinary words).
{
  assert.deepEqual([...SUPPLIER_VOICE_NAMES].sort(), VOICE_CATALOGUE.map((v) => v.name).sort(), "the scan lists exactly the catalogue's 71 voice names (read, not typed)");
  assert.deepEqual(SUPPLIER_VOICES.openai.map((r) => r[0]), VOICE_IDS, "the list's OpenAI block == lib/voice/public.ts VOICE_GENDER (the tenant-safe table)");
  for (const engine of ["openai", "gemini", "xai"] as const) {
    const names = VOICE_CATALOGUE.filter((v) => v.engine === engine).map((v) => v.name);
    for (const n of names) {
      for (const q of ['"', "'", "`"]) assert.ok(hits(`var a=${q}${n}${q};`).has(`voice name ${q}${n}${q}`), `${engine}: ${q}${n}${q} in a chunk → a hit`);
      assert.equal(hits(`a ${n} breeze over the ${n}s`).size, 0, `${engine}: « ${n} » loose in prose → no hit`);
    }
  }
  assert.equal(hits('{"voice":"marin"}').size, 1, "a planted chunk with \"marin\" → a hit");
  assert.equal(hits("a marin breeze").size, 0, "the same word in prose → no hit");
  assert.equal(hits('"Marin"').size, 0, "exact case only");
  assert.equal(hits('"marina"').size, 0, "the whole literal only");
  assert.equal(hits('"/api/voice/samples/marin/warm/fr"').size, 0, "LIMIT: a name inside a longer literal (a URL path) is not caught by this rule");
}

// THE CAN'T-GROW TEST: the temporary voice-name exemptions of issue #666 are
// gone (the slugs landed end to end); the list is pinned at ZERO.
{
  const PINNED = { chunk: 0, payload: 0 };
  const count = (k: string) => VOICE_NAME_EXEMPTIONS.filter((e) => e.kind === k).length;
  assert.deepEqual({ chunk: count("chunk"), payload: count("payload") }, PINNED, "the exemption list is pinned at zero (issue #666 closed it): it can't grow");
  assert.equal(VOICE_NAME_EXEMPTIONS.length, 0);
  assert.deepEqual(exemptionProblems(VOICE_NAME_EXEMPTIONS), []);
  // The three snippets that were exempt are RED now, and every other voice-name literal too.
  for (const planted of ['a=["marin","cedar","coral","ballad","sage","ash"]', 'b={version:1,voiceId:"marin",style:"warm"}', 'c={name:"",agentName:"Sarah",voice:"marin",language:"fr"}', 'x=["alloy"]', 'y={voice:"verse"}', 'v={voiceId:"marin"}']) {
    assert.ok([...hits(planted).keys()].some((k) => k.startsWith("voice name")), `RED on ${planted}`);
  }
  // And in a page's server payload: no voice name is let through any more.
  assert.equal(payloadVoiceNamesExempt(), false, "no payload entry: a voice name in the payload is a hit");
  const page = `<script>self.__next_f.push([1,${JSON.stringify('5:{"profile":{"voiceId":"marin"}}')}])</script>`;
  assert.deepEqual([...hits(page).keys()], ['payload voice name "marin"'], "the stored voiceId in a page payload: RED");
  // Mutants on the list itself (what an entry would have to be): without #666, widened to a bare name, no reason → RED.
  const base = [...VOICE_NAME_EXEMPTIONS];
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: 'voice:"alloy"', reason: "planted", issue: "later" }]).length, 1, "RED: an extra entry without #666");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: '"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: widened to a bare quoted name");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: "marin", reason: "planted", issue: "#666" }]).length, 1, "RED: widened to a bare word");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: "", reason: "", issue: "#666" }]).length, 2, "RED: no reason, no voice literal");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", literal: '"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: a payload entry that exempts something");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", at: "marin", reason: "planted", issue: "#666" }]).length, 1, "RED: a location widened to a bare name");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", at: '"voice":"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: a location that holds a name");
  // A grown list fails the pin.
  const grown = [...base, { kind: "chunk", source: "x", literal: 'voice:"alloy"', reason: "planted", issue: "#666" }];
  assert.notDeepEqual({ chunk: grown.filter((e) => e.kind === "chunk").length, payload: 0 }, PINNED, "presence: one more entry breaks the pin");
}

// THE PAGE'S RSC PAYLOAD (issue #666): the inline payload pushes are JS
// string literals, every quote escaped; the scan decodes them before matching.
{
  const keys = (m: Map<string, string[]>) => [...m.keys()];
  // Built as a real page writes it: the payload line JSON-encoded into the push.
  const push = (line: string) => `<script>self.__next_f.push([1,${JSON.stringify(line)}])</script>`;
  const planted = push('5:["$","div",null,{"voice":"marin"}]\n');
  assert.ok(planted.includes('\\"marin\\"'), "the planted name sits escaped in the HTML, as Next writes it");
  // The literal rule alone (no decoding) is blind to it: this is what the decoding is for.
  assert.equal(keys(hits(planted.replace("__next_f", "__other_f"))).length, 0, "presence control: undecoded, the escaped literal is NOT seen");
  assert.equal(inlinePayload(planted), '5:["$","div",null,{"voice":"marin"}]\n', "decoded: the payload line exactly");
  assert.deepEqual(keys(inlinePayloadHits(planted, { exempt: false })), ['payload voice name "marin"'], "decoded: the voice-name literal is a hit");
  // A word spelled with an escape (e = "e") is only seen once decoded.
  const spelled = '<script>self.__next_f.push([1,"9:{\\"w\\":\\"de\\u0065pgram\\"}"])</script>';
  assert.ok(!spelled.includes("deepgram"), "the raw HTML does not spell it");
  assert.deepEqual(keys(hits(spelled)), ["payload deepgram"], "hits() on a page reads its decoded payload");
  // Several pushes, other push kinds and clean copy.
  const page = `<script>self.__next_f.push([0])</script>${push("1:I[123,[],\"\"]\n")}${push('2:{"title":"Votre réceptionniste"}\n')}`;
  assert.equal(inlinePayload(page), '1:I[123,[],""]\n\n2:{"title":"Votre réceptionniste"}\n');
  assert.equal(hits(page).size, 0, "clean payload: no hit");
  assert.equal(inlinePayload("<p>no payload</p>"), "");
  // Supplier words in the payload are never exempt; voice names only while a payload entry of #666 remains.
  assert.deepEqual(keys(inlinePayloadHits(push('3:{"m":"gpt-4o"}'), { exempt: true })), ["payload gpt-4"]);
  assert.deepEqual(keys(inlinePayloadHits(planted, { exempt: true })), [], "temporarily exempt: a voice name in the payload");
  assert.equal(payloadVoiceNamesExempt([]), false, "no payload entry: voice names in the payload are hits");
  assert.equal(payloadVoiceNamesExempt([{ kind: "payload" }] as unknown as typeof VOICE_NAME_EXEMPTIONS), true);
  assert.equal(payloadVoiceNamesExempt(), false, "the default reads the list (empty: not exempt)");
  // A fetched RSC payload (text/x-component) is plain JSON lines: matched as is.
  assert.deepEqual(keys(rscHits('0:["$","p",null,{"voice":"cedar","x":"twilio"}]', { exempt: false })), ['rsc voice name "cedar"', "rsc twilio"]);
  assert.deepEqual(keys(rscHits('0:["$","p",null,{"voice":"cedar"}]', { exempt: true })), []);
  assert.equal(rscHits('0:["$","p",null,{"voice":"liat"}]', { exempt: false }).size, 0, "a slug is not a supplier name");
}

// A supplier voice name used as an OBJECT KEY (#666: a client table keyed by supplier names).
{
  const keys = (t: string) => [...hits(t).keys()];
  assert.deepEqual(keys('var t={marin:"f",cedar:"m"};'), ["voice name key marin", "voice name key cedar"], "a planted {marin:\"f\"} chunk → hit");
  assert.deepEqual(keys('e={a:1, ash :2}'), ["voice name key ash"], "after a comma, spaces allowed");
  assert.deepEqual(keys('{"marin":"f"}'), ['voice name "marin"'], "a quoted key: the literal rule");
  // Presence control the other way: prose, other case, a longer word → no hit.
  assert.deepEqual(keys("<p>marin: a breeze</p>"), [], "prose in an HTML text node: no hit");
  assert.deepEqual(keys('{Marin:1,marina:2,"liat":3}'), [], "exact case, the whole name; a slug is not a supplier name");
  // The colour exception (VP 14/12): d3-color's named-colour table (recharts → victory-vendor/d3-color) is not a voice table.
  assert.deepEqual(keys("var n={chocolate:0xd2691e,coral:0xff7f50,cornflowerblue:0x6495ed}"), [], "a 0x colour value: no hit (the measured false positive)");
  assert.deepEqual(keys('t={coral:"f",cedar:"m"}'), ["voice name key coral", "voice name key cedar"], "presence control: a real voice table is still caught");
  assert.deepEqual(keys("t={coral:1,ash:true}"), ["voice name key coral", "voice name key ash"], "any non-0x value: still a hit");
  // The table that used to ship (lib/voice/public.ts VOICE_GENDER, now server-only) would be RED.
  const formerTable = `x={${VOICE_IDS.map((n) => `${n}:"f"`).join(",")}}`;
  assert.equal(keys(formerTable).length, VOICE_IDS.length, "every key of the former client table is a hit");
}

// ── Values the BUILD generates, excluded by EXACT string (main's red on 0c92564e) ──
// DECLARED addition 2026-12-17: Next's random build id « gsjX9bZiHmVrR5XAI7Aey » (serialized as
// "b":"…" in every RSC payload) contains « XAI ». The match stays AS BROAD AS BEFORE; only values
// read from the build (its BUILD_ID, its static file paths) are blanked, never a « looks random » rule.
{
  // 1. As broad as before: camelCase keys, values, upper case, the domain.
  for (const t of ["advanced.openaiTurnMode", '{"grokReasoning":1}', '{"k":"voiceOverrides.xai"}', "<p>XAI</p>", "see docs.x.ai", '{"x":"x.ai"}']) {
    assert.ok(hits(t).size > 0, `still caught: ${t}`);
  }
  // 2. The build id, when passed, is not a hit; the SAME text without it is (presence control).
  const ID = "gsjX9bZiHmVrR5XAI7Aey";
  const payload = `0:{"b":"${ID}","f":[]}`;
  assert.equal(hits(payload).size > 0, true, "presence: the build id alone IS a hit (today's red)");
  assert.equal(hits(payload, { buildValues: [ID] }).size, 0, "the build's own id, excluded by its exact value → no hit");
  assert.equal(rscHits(payload, { buildValues: [ID] }).size, 0, "the same for an RSC payload");
  // 3. Only the EXACT value: a different build id excludes nothing; a supplier word next to the id is still caught.
  assert.ok(hits(payload, { buildValues: ["someOtherBuildId42"] }).size > 0, "another build's id excludes nothing");
  assert.ok(hits(`{"b":"${ID}","engine":"xai"}`, { buildValues: [ID] }).size > 0, "a real word beside the build id: still caught");
  assert.ok(hits("ab12XAIcd34", { buildValues: [ID] }).size > 0, "a planted id-like token that is NOT the build id: caught");
  // 4. Blanking keeps the length (indexes and boundaries).
  assert.equal(stripBuildValues(`x${ID}y`, [ID]), `x${"#".repeat(ID.length)}y`);
  // 5. The build-bound matcher (VP 17/12): the build id ONLY, with rails. FIXTURES only.
  const dir = mkdtempSync(join(tmpdir(), "bundle-build-"));
  try {
    const BID = "gsjX9bZiHmVrR5XAI7Aey"; // carries « XAI »: excluded only as the exact build id
    writeFileSync(join(dir, "BUILD_ID"), `${BID}\n`);
    mkdirSync(join(dir, "static", "media"), { recursive: true });
    mkdirSync(join(dir, "static", "chunks"), { recursive: true });
    // Next's real font name: « s » / « p » are markers. #812 excluded « p » from it.
    writeFileSync(join(dir, "static", "media", "a036da9e181f7bda-s.p.17c61zbdzi3u-.woff2"), "");
    writeFileSync(join(dir, "static", "chunks", "ab12xaiZ9q3k1.js"), "");
    const bb = buildBound(dir);
    assert.deepEqual(bb.values, [BID], "the build id, and ONLY it (no file-name hash class)");
    assert.equal(bb.rail, null, "a real-shaped build passes the rails");
    assert.ok(!bb.values.includes("p"), "the font marker « p » is never excluded");
    assert.ok(bb.hits("<p>deepgram</p>").size > 0, "a « p » word is still caught with the build's values");
    assert.ok(bb.hits('<script src="/_next/static/chunks/ab12xaiZ9q3k1.js">').size > 0, "a chunk name is no longer excluded (strict)");
    assert.ok(hits(`0:{"b":"${BID}","f":[]}`).size > 0, "presence: the id alone IS a hit without the build's values");
    assert.equal(bb.hits(`0:{"b":"${BID}","f":[]}`).size, 0, "the build id itself: excluded");
    assert.ok(hits(`0:{"b":"${BID}","f":[]}`, { buildValues: ["OTHERbuildId12345678"] }).size > 0, "the same id string under another BUILD_ID: caught");
    // The inline payload still parses after blanking: the id AND an escaped word inside self.__next_f.push.
    const inline = `<script>self.__next_f.push([1,"5:{\\"b\\":\\"${BID}\\",\\"w\\":\\"d\\u0065epgram\\"}"])</script>`;
    assert.ok([...bb.hits(inline).keys()].some((k) => k.startsWith("payload ")), "the escaped word is reported from the decoded inline payload");
    // Presence: #812's « p » blanking breaks that same parse → the word is no longer reported.
    assert.ok(![...hits(inline, { buildValues: [BID, "p"] }).keys()].some((k) => k.startsWith("payload ")), "presence: blanking « p » breaks the inline parse (#812's bug)");
    // Rails: refuse a short value, a value that isn't the BUILD_ID, and a value that eats the inline parse.
    assert.match(buildValueRails(["p"], dir) ?? "", /shorter than 12/);
    assert.match(buildValueRails(["gsjX9bZiHmVrR5XAI7Aez"], dir) ?? "", /not verbatim the build's BUILD_ID/);
    const eater = mkdtempSync(join(tmpdir(), "bundle-eater-"));
    writeFileSync(join(eater, "BUILD_ID"), "self.__next_f.push\n");
    assert.match(buildValueRails(["self.__next_f.push"], eater) ?? "", /inline RSC payload no longer yields/, "presence: a value that breaks the parse → refused");
    rmSync(eater, { recursive: true, force: true });
    assert.deepEqual(RAIL_WORDS, ["openai", "xai", "gemini", "grok", "deepgram", "elevenlabs", "livekit"]);
    const none = buildBound(join(dir, "missing"));
    assert.deepEqual(none.values, [], "no build → nothing excluded");
    assert.equal(none.rail, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log("ALL TENANT-BUNDLE-MATCH TESTS PASSED");
