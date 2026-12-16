// Structural comparison of two payload snapshots
// (scripts/openai-latest-model-snapshot.ts), signed tokens normalised first:
// a route token (2 parts: base64url(claims).sig) or a JWT (3 parts) becomes
// its claims without iat / exp (the signature and the second's tick vary).
//   node compare.mjs identical  <main.json> <branch.json>
//     → every case deep-equal (status + body).
//   node compare.mjs model-only <main.json> <branch.json> <today> <latest> <case,case,…>
//     → per case: deep-equal once every `model` leaf is removed; each `model`
//       leaf that differs is <today> on main and <latest> on the branch; the
//       cases with such a diff are EXACTLY the listed ones.
//   … model-only <main> <branch> <today> <latest> <cases> <envToday> <envCases>
//     → the same, plus a second group: on <envCases> a differing `model` leaf
//       is <envToday> on main (main's literal env default, gone since E0) and
//       <latest> on the branch; the changed cases are EXACTLY <cases> ∪ <envCases>.
// Exit 1 with one line per problem.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

import { dropAddedSincePin } from "../payload-added-since-pin.mjs";
import { alignVoiceV2SincePin } from "../voice-v2-since-pin.mjs";

const [mode, mainFile, branchFile, today, latest, listed, envToday, envListed] = process.argv.slice(2);
const envCases = new Set((envListed ?? "").split(",").filter(Boolean));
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

/** The differing leaf paths (mock data only), for the failure message. */
function leafDiff(p, u, v) {
  if (JSON.stringify(u) === JSON.stringify(v)) return [];
  const obj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  if (obj(u) && obj(v)) return [...new Set([...Object.keys(u), ...Object.keys(v)])].flatMap((key) => leafDiff(`${p}.${key}`, u[key], v[key]));
  return [`${p || "<root>"} (${JSON.stringify(u)?.slice(0, 60)} → ${JSON.stringify(v)?.slice(0, 60)})`];
}

const a = load(mainFile);
const b = load(branchFile);
const problems = [];
assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), "the same cases");
const changed = [];
for (const k of Object.keys(a).sort()) {
  if (a[k].status !== b[k].status) problems.push(`${k}: status ${a[k].status} → ${b[k].status}`);
  // Keys added after the pin (canDeliverOwnerRecap), checked then set aside; then the voice v2
  // changes (the language block, the outbound temperature / reactivite), on their path only.
  const [x, y] = alignVoiceV2SincePin(body(a[k].text), dropAddedSincePin(body(a[k].text), body(b[k].text)));
  if (mode === "identical") {
    try {
      assert.deepEqual(y, x);
    } catch {
      problems.push(`${k}: differs`);
    }
    continue;
  }
  // model-only: strip every `model` leaf, checking each one that differs.
  const diffs = [];
  const strip = (p, u, v) => {
    if (u && v && typeof u === "object" && typeof v === "object" && !Array.isArray(u) && !Array.isArray(v)) {
      const ou = {};
      const ov = {};
      for (const key of new Set([...Object.keys(u), ...Object.keys(v)])) {
        if (key === "model" && key in u && key in v && typeof u[key] === "string" && typeof v[key] === "string") {
          if (u[key] !== v[key]) diffs.push([`${p}.${key}`, u[key], v[key]]);
          continue;
        }
        const [su, sv] = strip(`${p}.${key}`, u[key], v[key]);
        if (key in u) ou[key] = su;
        if (key in v) ov[key] = sv;
      }
      return [ou, ov];
    }
    if (Array.isArray(u) && Array.isArray(v) && u.length === v.length) {
      const r = u.map((e, i) => strip(`${p}[${i}]`, e, v[i]));
      return [r.map((e) => e[0]), r.map((e) => e[1])];
    }
    return [u, v];
  };
  const [sx, sy] = strip("", x, y);
  try {
    assert.deepEqual(sy, sx);
  } catch {
    problems.push(`${k}: differs beyond the model id: ${leafDiff("", sx, sy).slice(0, 8).join(", ")}`);
  }
  const from = envCases.has(k) ? envToday : today;
  for (const [p, u, v] of diffs) {
    if (u !== from || v !== latest) problems.push(`${k}${p}: ${u} → ${v} (want ${from} → ${latest})`);
  }
  if (diffs.length) changed.push(k);
  console.log(`${k}\t${diffs.length ? diffs.map(([p]) => p).join(" ") : "unchanged"}`);
}
if (mode === "model-only") {
  const want = [...new Set([...(listed ?? "").split(",").filter(Boolean), ...envCases])].sort();
  if (JSON.stringify(changed.sort()) !== JSON.stringify(want)) problems.push(`changed cases ${JSON.stringify(changed)} ≠ expected ${JSON.stringify(want)}`);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`${mode}: ${Object.keys(a).length} cases ok`);
