#!/usr/bin/env node
// Issue #692: a gated feature's strings must not reach the client while its
// gate is off. The vox home's try card has a voice row behind a server gate
// (app/vox-site/[locale]/page.tsx `voiceTry`); its copy, Vox.tryAgent.voice,
// is picked into the client messages only when that gate is on
// (components/vox/client-messages.ts VOX_GATED). This check reads what a
// BUILT app actually serves on the vox home (/fr, /en, on vox.localhost):
//   - the HTML (entity-decoded),
//   - the INLINE server payload (self.__next_f.push strings, decoded and
//     joined: a row split across two pushes is read whole),
//   - the FETCHED server payload (`RSC: 1`, as a client navigation gets it;
//     check-tenant-bundle.mjs fetchRsc, its `_rsc` 307 followed once).
//
//   node scripts/check-gated-messages.mjs off <baseUrl>   app started with VOICE_TRY unset
//   node scripts/check-gated-messages.mjs on  <baseUrl>   suite 93's --voice-try-base-url app
//                                                         (VOICE_TRY=on + PUBLIC_AGENT_TEST=on)
//   node scripts/check-gated-messages.mjs --canary-only
//
// off: no SENSOR string in any of the three reads. on: every SENSOR string in
// both payloads. Either way the PRESENCE control (a public tryAgent string
// that every visitor's messages carry) must be seen in both payloads, or the
// reads saw nothing and the check FAILS. Before any page, a planted payload
// on a throwaway local server goes through the same fetch + decode + match
// path (runCanary): a sensor that cannot see a planted string fails the run.
// The base URL's host is replaced by vox.localhost (the app must list
// "vox=vox.localhost" in SITE_HOSTS, as suite 93's standalone runner does).
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createClient, fetchRsc } from "./check-tenant-bundle.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LOCALES = ["fr", "en"];
export const VOX_HOST = "vox.localhost";
/** The gated copy's sensors: distinctive sentences of Vox.tryAgent.voice (no common words). */
export const SENSOR_KEYS = ["tryAgent.voice.tip.kept", "tryAgent.voice.capped.global", "tryAgent.voice.unavailable"];
/** The presence control: a public tryAgent sentence every visitor's messages carry, gate on or off. */
export const PRESENCE_KEY = "tryAgent.sample";

const at = (obj, dotted) => dotted.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
/** The vox catalogue of one locale (messages/vox/<l>.json, the source the app ships). */
export const catalogue = (l) => JSON.parse(readFileSync(path.join(ROOT, "messages", "vox", `${l}.json`), "utf8"));
/** The sensor and presence strings of one locale, read from the catalogue (never typed here). */
export function sensorsOf(l, cat = catalogue(l)) {
  const sensors = SENSOR_KEYS.map((k) => ({ key: k, text: at(cat.Vox, k) }));
  for (const s of sensors) if (typeof s.text !== "string" || s.text.length < 24) throw new Error(`${l}: sensor Vox.${s.key} is not a sentence`);
  const presence = { key: PRESENCE_KEY, text: at(cat.Vox, PRESENCE_KEY) };
  if (typeof presence.text !== "string") throw new Error(`${l}: presence Vox.${PRESENCE_KEY} missing`);
  return { sensors, presence };
}

const PUSH = /self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g;
/** The inline payload's data pushes (type 1), decoded and joined with nothing (a split row is read whole). */
export function inlineData(html) {
  let out = "";
  for (const m of html.matchAll(PUSH)) {
    try {
      out += JSON.parse(m[1]);
    } catch {
      out += m[1];
    }
  }
  return out;
}
const decodeEntities = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
/** Where a string sits in a payload: as a JSON string literal's body (how Flight writes a message). */
const inPayload = (payload, text) => payload.includes(JSON.stringify(text).slice(1, -1));

/** One page's three reads: which sensors each holds, and whether both payloads hold the presence string. */
export async function readPage(client, page, { sensors, presence }) {
  const res = await client.get(page);
  const html = res.status === 200 ? await res.text() : "";
  const inline = inlineData(html);
  const rsc = await fetchRsc(client, page);
  const rscText = rsc.status === 200 && rsc.type.includes("text/x-component") ? rsc.text : "";
  const htmlText = decodeEntities(html);
  return {
    page,
    status: res.status,
    rscStatus: `HTTP ${rsc.status} ${rsc.type || "(no type)"}`,
    html: sensors.filter((s) => htmlText.includes(s.text)).map((s) => s.key),
    inline: sensors.filter((s) => inPayload(inline, s.text)).map((s) => s.key),
    rsc: sensors.filter((s) => inPayload(rscText, s.text)).map((s) => s.key),
    presence: {
      inline: inPayload(inline, presence.text),
      rsc: inPayload(rscText, presence.text),
    },
  };
}

/** The verdict of one read for a mode: a list of problems (empty = this page passes). */
export function problems(r, mode, sensorCount = SENSOR_KEYS.length) {
  const out = [];
  if (r.status !== 200) out.push(`${r.page}: HTTP ${r.status}`);
  if (!r.presence.inline) out.push(`${r.page}: presence control MISSED in the inline payload`);
  if (!r.presence.rsc) out.push(`${r.page}: presence control MISSED in the RSC fetch (${r.rscStatus})`);
  if (mode === "off") {
    for (const where of ["html", "inline", "rsc"]) if (r[where].length) out.push(`${r.page}: gate off, yet ${where} holds ${r[where].join(", ")}`);
  } else {
    for (const where of ["inline", "rsc"]) if (r[where].length !== sensorCount) out.push(`${r.page}: gate on, yet ${where} holds ${r[where].length}/${sensorCount} sensors`);
  }
  return out;
}

export const line = (r) =>
  `${r.page}: HTTP ${r.status}, RSC ${r.rscStatus}; sensors html ${r.html.length}, inline ${r.inline.length}, rsc ${r.rsc.length}; presence inline ${r.presence.inline ? "SEEN" : "MISSED"}, rsc ${r.presence.rsc ? "SEEN" : "MISSED"}`;

/**
 * The presence control of the sensor itself: a throwaway server on 127.0.0.1
 * serves a page whose inline payload carries `messages` (split across two
 * pushes, every "e" written as a \u escape) and whose RSC answer carries
 * them too, as Flight writes a client prop. Returns readPage's result.
 */
export async function plantedRead(messages, l = "fr", strings = sensorsOf(l)) {
  const row = `5:${JSON.stringify(["$", "$L6", null, { messages }])}\n`;
  const cut = Math.floor(row.length / 2);
  // Every "e" of the literal written as \u0065: the raw HTML never spells a sensor, only a decoding read sees it.
  const push = (s) => `<script>self.__next_f.push([1,${JSON.stringify(s).replace(/e/g, "\\u0065")}])</script>`;
  const server = createServer((req, res) => {
    if (req.url === "/planted" && req.headers.rsc === "1") {
      res.writeHead(200, { "content-type": "text/x-component" });
      res.end(row);
    } else if (req.url === "/planted") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><html><body><p>planted</p>${push(row.slice(0, cut))}${push(row.slice(cut))}</body></html>`);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve(undefined));
    });
    const address = server.address();
    const port = address && typeof address === "object" ? address.port : 0;
    return await readPage(createClient(`http://127.0.0.1:${port}`), "/planted", strings);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
}

/** The canary: the full catalogue planted → every sensor and the presence control seen in both payloads. */
export async function runCanary(read = plantedRead) {
  const r = await read({ Vox: catalogue("fr").Vox });
  const seen = r.inline.length === SENSOR_KEYS.length && r.rsc.length === SENSOR_KEYS.length && r.presence.inline && r.presence.rsc;
  return { seen, r };
}

/** The command; returns the exit code. */
export async function main(argv, { canary = runCanary } = {}) {
  const c = await canary();
  console.log(
    `canary (planted payload): sensors inline ${c.r.inline.length}/${SENSOR_KEYS.length}, rsc ${c.r.rsc.length}/${SENSOR_KEYS.length}; presence inline ${c.r.presence.inline ? "SEEN" : "MISSED"}, rsc ${c.r.presence.rsc ? "SEEN" : "MISSED"}`,
  );
  if (!c.seen) {
    console.log("FAIL: the sensors did not see the planted payload (0 pages read)");
    return 1;
  }
  if (argv[0] === "--canary-only") {
    console.log("PASS: canary seen (canary only: 0 pages read)");
    return 0;
  }
  const [mode, base] = argv;
  if ((mode !== "on" && mode !== "off") || !base) {
    console.error("usage: check-gated-messages.mjs off|on <baseUrl> | --canary-only");
    return 2;
  }
  const url = new URL(base);
  url.hostname = VOX_HOST;
  const client = createClient(url.origin);
  const all = [];
  for (const l of LOCALES) {
    const r = await readPage(client, `/${l}`, sensorsOf(l));
    console.log(line(r));
    const p = problems(r, mode);
    for (const x of p) console.log(`  ✗ ${x}`);
    all.push(...p);
  }
  const what = mode === "off" ? "no Vox.tryAgent.voice sensor in the HTML, inline payload or RSC fetch" : "every Vox.tryAgent.voice sensor in the inline payload and the RSC fetch";
  console.log(all.length ? `FAIL: gate ${mode}: ${all.length} problem(s)` : `PASS: gate ${mode}: ${what} (canary seen; presence control SEEN; ${LOCALES.length} pages)`);
  return all.length ? 1 : 0;
}

// Run only as a command; imported (the unit test), it only exports.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.log(`FAIL: ${e?.message ?? e}`);
      process.exit(1);
    },
  );
}
