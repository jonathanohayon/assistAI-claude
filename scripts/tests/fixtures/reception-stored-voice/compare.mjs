// Structural comparison of two payload snapshots
// (scripts/reception-stored-voice-snapshot.ts), signed tokens normalised first
// (a route token / JWT becomes its claims without iat / exp).
//   node compare.mjs selfcheck <a.json>
//     → the comparison DETECTS a planted one-leaf change (and nothing else);
//   node compare.mjs identical <main.json> <branch.json>
//     → every case deep-equal (status + body);
//   node compare.mjs leaves <main.json> <branch.json> <expected.json>
//     → per case, the sorted list of changed leaf paths EQUALS expected[case]
//       (a case absent from expected.json must not change at all).
// Exit 1 with one line per problem.
import { readFileSync } from "node:fs";

import { dropAddedSincePin } from "../payload-added-since-pin.mjs";
import { alignVoiceV2SincePin } from "../voice-v2-since-pin.mjs";

const [mode, aFile, bFile, expFile] = process.argv.slice(2);
const load = (f) => JSON.parse(readFileSync(f, "utf8"));
const B64URL = /^[A-Za-z0-9_-]+$/;

function claimsOf(s) {
  const parts = s.split(".");
  if ((parts.length !== 2 && parts.length !== 3) || !parts.every((p) => p && B64URL.test(p))) return null;
  try {
    const c = JSON.parse(Buffer.from(parts.length === 2 ? parts[0] : parts[1], "base64url").toString("utf8"));
    if (!c || typeof c !== "object" || Array.isArray(c)) return null;
    const { iat: _i, exp: _e, ...rest } = c;
    return { __token: parts.length, claims: norm(rest) };
  } catch {
    return null;
  }
}
function norm(x) {
  if (typeof x === "string") return claimsOf(x) ?? x;
  if (Array.isArray(x)) return x.map(norm);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, norm(v)]));
  return x;
}
const body = (t) => {
  try {
    return norm(JSON.parse(t));
  } catch {
    return { __text: t };
  }
};
const obj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/** Every changed leaf path (objects walked; arrays and scalars compared whole). */
function leaves(u, v, p = "") {
  if (JSON.stringify(u) === JSON.stringify(v)) return [];
  if (obj(u) && obj(v)) return [...new Set([...Object.keys(u), ...Object.keys(v)])].sort().flatMap((k) => leaves(u[k], v[k], p ? `${p}.${k}` : k));
  return [p || "<root>"];
}

/** Per case: the changed leaves (status as the "<status>" leaf). */
function diff(a, b, align = true) {
  const out = {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    if (!(k in a) || !(k in b)) {
      out[k] = ["<case missing>"];
      continue;
    }
    // Keys added after the pin (canDeliverOwnerRecap), checked then set aside; then the voice v2
    // language block, on its path only (scripts/tests/fixtures/voice-v2-since-pin.mjs).
    const y0 = dropAddedSincePin(body(a[k].text), body(b[k].text));
    const [x, y] = align ? alignVoiceV2SincePin(body(a[k].text), y0) : [body(a[k].text), y0];
    const l = leaves(x, y);
    if (a[k].status !== b[k].status) l.unshift("<status>");
    out[k] = l;
  }
  return out;
}

const problems = [];
if (mode === "selfcheck") {
  const a = load(aFile);
  const first = Object.keys(a).sort()[0];
  const planted = JSON.parse(JSON.stringify(a));
  const b = JSON.parse(planted[first].text);
  b.voiceProfile = { ...(b.voiceProfile ?? {}), speakingStyle: "planted" };
  planted[first].text = JSON.stringify(b);
  const d = diff(a, planted, false);
  const changed = Object.entries(d).filter(([, l]) => l.length);
  if (changed.length !== 1 || changed[0][0] !== first || JSON.stringify(changed[0][1]) !== JSON.stringify(["voiceProfile.speakingStyle"])) {
    problems.push(`selfcheck: the planted leaf was not detected exactly: ${JSON.stringify(changed)}`);
  }
  const same = Object.values(diff(a, a, false)).filter((l) => l.length).length;
  if (same) problems.push("selfcheck: identical snapshots reported a change");
  if (!problems.length) console.log(`selfcheck: the planted one-leaf change is detected (${first} voiceProfile.speakingStyle); identical = no change`);
} else {
  const a = load(aFile);
  const b = load(bFile);
  const expected = mode === "leaves" ? load(expFile) : {};
  if (mode !== "identical" && mode !== "leaves") problems.push(`unknown mode ${mode}`);
  for (const k of Object.keys(expected)) if (!(k in a)) problems.push(`expected names an unknown case: ${k}`);
  const d = diff(a, b);
  for (const [k, l] of Object.entries(d)) {
    const want = (expected[k] ?? []).slice().sort();
    if (JSON.stringify(l) !== JSON.stringify(want)) problems.push(`${k}: changed ${JSON.stringify(l)} ≠ expected ${JSON.stringify(want)}`);
    console.log(`${k}\t${l.length ? l.join(" ") : "unchanged"}`);
  }
  if (!problems.length) console.log(`${mode}: ${Object.keys(d).length} cases ok`);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
