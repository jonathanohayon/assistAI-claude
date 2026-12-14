// The tenant-bundle matcher: real supplier and tool names are caught,
// per-request base64 noise is not. Mock strings only.
// Run with:  npx tsx scripts/tests/tenant-bundle-match.test.ts

import assert from "node:assert/strict";

import { anonymousDemoInstructions } from "../../lib/demo-instructions";
import { REALTIME_INSTRUCTIONS } from "../../lib/realtime";
import { ADMIN_ONLY_MARKERS, hits, INSTRUCTION_MARKERS, inBase64Run, inBase64UrlRun, inlinePayload, inlinePayloadHits, payloadVoiceNamesExempt, rscHits, SUPPLIER_VOICE_NAMES, VOICE_NAME_EXEMPTIONS, exemptionProblems } from "../tenant-bundle-match.mjs";
import { VOICE_CATALOGUE } from "../../lib/voice/catalogue";
import { VOICE_IDS } from "../../lib/voice/public";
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

// THE CAN'T-GROW TEST: the temporary voice-name exemptions (issue #666) are
// exactly the VP's measured spots, pinned; each named, reasoned, narrow.
{
  const PINNED = { chunk: 3, payload: 4 };
  const count = (k: string) => VOICE_NAME_EXEMPTIONS.filter((e) => e.kind === k).length;
  assert.deepEqual({ chunk: count("chunk"), payload: count("payload") }, PINNED, "the exemption list is pinned at 3 chunk + 4 payload entries (issue #666): it can't grow");
  assert.equal(VOICE_NAME_EXEMPTIONS.length, 7);
  assert.deepEqual(exemptionProblems(VOICE_NAME_EXEMPTIONS), [], "every entry: a reason, #666, a narrow literal");
  assert.deepEqual(
    VOICE_NAME_EXEMPTIONS.filter((e) => e.kind === "chunk").map((e) => e.literal),
    ['["marin","cedar","coral","ballad","sage","ash"]', 'version:1,voiceId:"marin"', 'agentName:"Sarah",voice:"marin"'],
    "the chunk entries are the measured snippets, exactly",
  );
  // Each exempted snippet is quiet; the same names anywhere else are not.
  const exemptedChunk = 'a=["marin","cedar","coral","ballad","sage","ash"];b={version:1,voiceId:"marin",style:"warm"};c={name:"",agentName:"Sarah",voice:"marin",language:"fr"}';
  assert.equal([...hits(exemptedChunk).keys()].filter((k) => k.startsWith("voice name")).length, 0, "the three measured snippets: no hit");
  // Mutants: a NEW supplier-name literal outside the list → RED.
  for (const planted of ['x=["alloy"]', 'y={voice:"verse"}', 'z=["marin","cedar"]', 'w={version:2,voiceId:"marin"}', 'v={voiceId:"marin"}']) {
    assert.ok([...hits(planted).keys()].some((k) => k.startsWith("voice name")), `RED on ${planted}`);
  }
  // Mutants on the list itself: an entry without #666, an entry widened to a bare name → RED.
  const base = [...VOICE_NAME_EXEMPTIONS];
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: 'voice:"alloy"', reason: "planted", issue: "later" }]).length, 1, "RED: an extra entry without #666");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: '"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: widened to a bare quoted name");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: "marin", reason: "planted", issue: "#666" }]).length, 1, "RED: widened to a bare word");
  assert.equal(exemptionProblems([...base, { kind: "chunk", source: "x", literal: "", reason: "", issue: "#666" }]).length, 2, "RED: no reason, no voice literal");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", literal: '"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: a payload entry that exempts something");
  // The ONE located payload entry (the stored voiceId, #666): exactly that key path, never widened.
  const located = VOICE_NAME_EXEMPTIONS.filter((e) => e.kind === "payload" && "at" in e).map((e) => (e as { at: string }).at);
  assert.deepEqual(located, ['"profile":{"voiceId":'], "one located payload entry: the profile's voiceId");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", at: "marin", reason: "planted", issue: "#666" }]).length, 1, "RED: a location widened to a bare name");
  assert.equal(exemptionProblems([...base, { kind: "payload", source: "x", at: '"voice":"marin"', reason: "planted", issue: "#666" }]).length, 1, "RED: a location that holds a name");
  // A grown list fails the pin.
  assert.notEqual([...base, base[0]].length, 7, "presence: one more entry breaks the pinned count");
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
  assert.equal(payloadVoiceNamesExempt(), VOICE_NAME_EXEMPTIONS.some((e) => e.kind === "payload"), "the default reads the list");
  // A fetched RSC payload (text/x-component) is plain JSON lines: matched as is.
  assert.deepEqual(keys(rscHits('0:["$","p",null,{"voice":"cedar","x":"twilio"}]', { exempt: false })), ['rsc voice name "cedar"', "rsc twilio"]);
  assert.deepEqual(keys(rscHits('0:["$","p",null,{"voice":"cedar"}]', { exempt: true })), []);
  assert.equal(rscHits('0:["$","p",null,{"voice":"liat"}]', { exempt: false }).size, 0, "a slug is not a supplier name");
}

console.log("ALL TENANT-BUNDLE-MATCH TESTS PASSED");
