// V3: the vox public help (/<locale>/aide).
//   - every contract fact on the page comes from the code: the request the
//     web test REALLY sends (a fake fetch captures it), the modules it reads,
//     and, for the worker-only values, a pin with the worker's file:line;
//   - the copy never retypes a contract constant, and every field name it
//     mentions is a real one;
//   - fr/en parity of the help copy, one h1, a table of contents whose links
//     all land on a section, mock values only, no other site, no connector;
//   - the Node example runs for real (offline, 127.0.0.1);
//   - mutation proofs: each check fails on a mutant.
// Mock data only, no network. Run with:  npx tsx scripts/tests/vox-help.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path, { join } from "node:path";

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { HELP_SECTIONS, HelpContent } from "../../app/vox-site/[locale]/aide/HelpContent";
import {
  EXAMPLE_SECRET,
  RESPONSE_FIELD,
  TEST_RATE_LIMIT,
  formatSeconds,
  voxHelpFacts,
  voxRawBody,
  voxServerText,
  voxVerifyNodeText,
  voxVerifyPythonText,
  type VoxHelpFacts,
} from "../../app/vox-site/[locale]/aide/help-contract";
import { VOX_APOLOGY_LINES, VOX_CONTRACT, VOX_HOLD_LINES, VOX_HOLD_MS, VOX_LIMITS } from "../../components/vox/contract-facts";
import { TEST_OUTCOMES, testOutcomeId, testResultKey } from "../../components/vox/test-result";
import { TEST_REASONS, testOutcome } from "../../lib/connectors/client/connector-requests";
import { SafeUrlError } from "../../lib/net/safe-url";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VOX_PATHS } from "../../components/vox/routes";
import { VOX_ANCHORS } from "../../components/vox/sections";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";
import { CLIENT_AGENT_REQUEST_FIELDS, EXAMPLE_AGENT_URL, WORKER_HISTORY_TURNS, WORKER_VOICE_BUDGET_MS, exampleRequestBody } from "../../lib/tools/client-agent-help";
import {
  CLIENT_AGENT_SIGNATURE_HEADER,
  CLIENT_AGENT_TEST_BUDGET_MS,
  CLIENT_AGENT_TEST_MAX_BYTES,
  CLIENT_AGENT_TEST_QUESTIONS,
  CLIENT_AGENT_USER_AGENT,
  clientAgentTestBody,
  hasAnswer,
  runClientAgentTest,
  type TestFetch,
} from "../../lib/tools/client-agent-test";
import { CLIENT_AGENT_MODES } from "../../lib/tools/contract";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReturnType<typeof createElement>;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const render = (locale: VoxLocale, facts: VoxHelpFacts = voxHelpFacts) =>
  decode(renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(HelpContent, { locale, facts }))));
// Keeps the no-break space of "2,5 s" (only ASCII whitespace is collapsed).
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/[ \t\r\n]+/g, " ");
const help = (l: VoxLocale) => VOX_MESSAGES[l].Vox.help;
function flat(o: unknown, p = ""): [string, string][] {
  if (typeof o === "string") return [[p, o]];
  if (!o || typeof o !== "object") return [];
  return Object.entries(o).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k));
}
const words = (l: VoxLocale) => VOX_MESSAGES[l].Vox.contract.example;

/**
 * What the rendered page must show for these facts: the checker the page is
 * pinned with. Returns the missing items (empty = the page matches).
 */
function contractOffenders(html: string, locale: VoxLocale, f: VoxHelpFacts): string[] {
  const out: string[] = [];
  const need = (what: string, ok: boolean) => (ok ? null : out.push(what));
  const t = text(html);
  need(`header ${f.header} in the worked signature`, new RegExp(`${f.header}: [0-9a-f]{64}\\b`).test(html));
  need(`header ${f.header} in the server`, html.includes(`req.headers["${f.header.toLowerCase()}"]`));
  need(`header ${f.header} in the copy and the copy field`, html.includes(`>${f.header}</code>`) && html.includes(`>${f.header}</output>`));
  need(`user agent ${f.userAgent}`, html.includes(`User-Agent: ${f.userAgent}`));
  need("exactly the fields", JSON.stringify([...html.matchAll(/data-field="([^"]+)"/g)].map((m) => m[1])) === JSON.stringify([...f.fields]));
  for (const k of f.fields) {
    need(`field row ${k}`, html.includes(`data-field="${k}">${k}<`));
    need(`field in the signed body ${k}`, html.includes(`"${k}":`));
  }
  need(`lead ${f.leadBudgetMs}`, t.includes(formatSeconds(locale, f.leadBudgetMs)));
  need(`voice ${f.voiceBudgetMs}`, t.includes(formatSeconds(locale, f.voiceBudgetMs)));
  need(`hold ${f.holdMs}`, t.includes(formatSeconds(locale, f.holdMs)));
  need(`size ${f.maxKb}`, t.includes(`${f.maxKb}\u00a0${locale === "en" ? "KB" : "Ko"}`));
  const listed = (name: string) => {
    const at = html.indexOf(`data-list="${name}"`);
    const chunk = at < 0 ? "" : html.slice(at, html.indexOf("</span></span>", at));
    return [...chunk.matchAll(/<code[^>]*>([^<]*)<\/code>/g)].map((m) => m[1]);
  };
  need(`ports ${f.ports.join(",")}`, JSON.stringify(listed("ports")) === JSON.stringify(f.ports.map(String)));
  need(`languages ${f.languages.join(",")}`, JSON.stringify(listed("languages")) === JSON.stringify([...f.languages]));
  need(`history ${f.historyTurns}`, new RegExp(`\\b${f.historyTurns} (derniers tours|turns)`).test(t));
  need(`call id ${f.callIdLength}`, new RegExp(`: ${f.callIdLength} (caractères|lowercase)`).test(t));
  need(`answer field ${f.responseField}`, html.includes(`JSON.stringify({ ${f.responseField} })`) && html.includes(`>${f.responseField}</code>`));
  need(`ok status ${f.okStatus}`, t.includes(`${f.okStatus} `));
  need(`greeting turn ${f.greetingTurn}`, html.includes(`turn_id</code> ${locale === "fr" ? "à " : ""}${f.greetingTurn}`));
  need("links to /fonctionnement", [VOX_ANCHORS.modes, VOX_ANCHORS.contract, VOX_ANCHORS.timing].every((a) => html.includes(`href="/${locale}${VOX_PATHS.how}#${a}"`)));
  for (const m of f.modes) need(`mode ${m}`, html.includes(`data-mode="${m}"`));
  need("test question", t.includes(f.testQuestions[locale]));
  need("rate", t.includes(`${f.testRate.count} tests`) && t.includes(`${f.testRate.minutes} minutes`));
  // V10: the holding line's words, one row per call language.
  need("hold lines", JSON.stringify([...html.matchAll(/data-hold-language="([^"]+)"/g)].map((m) => m[1])) === JSON.stringify([...f.languages]));
  for (const l of f.languages) need(`hold line ${l}`, html.includes(`data-hold-line="${l}">${f.holdLines[l]}</bdi>`));
  return out;
}

/** Contract values the copy must never type itself (they come in as arguments). */
function retypeOffenders(values: [string, string][], f: VoxHelpFacts): string[] {
  const banned: RegExp[] = [
    new RegExp(f.header, "i"),
    new RegExp(f.userAgent.replace(/[.]/g, "\\."), "i"),
    ...[f.leadBudgetMs, f.voiceBudgetMs, f.holdMs].flatMap((ms) => [new RegExp(`\\b${ms}\\b`), new RegExp(`\\b${String(ms / 1000).replace(".", "[.,]")}\\s?s\\b`)]),
    new RegExp(`\\b${f.maxKb}\\b`),
    ...f.ports.map((p) => new RegExp(`\\b${p}\\b`)),
    new RegExp(`\\b${f.historyTurns}\\b`),
    new RegExp(`\\b${f.callIdLength}\\b`),
    new RegExp(`\\b${f.testRate.count} tests|\\b${f.testRate.minutes} minutes`),
  ];
  const out: string[] = [];
  for (const [k, v] of values) {
    if (k.startsWith("example.")) continue; // the mock conversation
    for (const re of banned) if (re.test(v)) out.push(`${k}: ${re}`);
  }
  return out;
}

/** Every <c>…</c> code word of the copy must be a real contract name. */
function codeWordOffenders(values: [string, string][], allowed: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [k, v] of values) for (const m of v.matchAll(/<c>([^<]*)<\/c>/g)) if (!allowed.has(m[1])) out.push(`${k}: ${m[1]}`);
  return out;
}

const OTHER_SITES = /aitamara|leads\.|réception|reception|centre d'appels|call cent|receptionist|réceptionniste/i;
const CONNECTORS = /n8n|make\.com|\bMake\b|dify|zapier|botpress|voiceflow|flowise|langflow|sans développeur|without a developer|no-code/i;

let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n`, e);
  }
}

async function main() {
  // ── 1. Sources: each fact is the code's value ──────────────────────────────
  await test("facts come from the modules the request uses", () => {
    assert.equal(voxHelpFacts.header, CLIENT_AGENT_SIGNATURE_HEADER);
    assert.equal(voxHelpFacts.userAgent, CLIENT_AGENT_USER_AGENT);
    assert.deepEqual(voxHelpFacts.fields, CLIENT_AGENT_REQUEST_FIELDS);
    assert.equal(voxHelpFacts.leadBudgetMs, CLIENT_AGENT_TEST_BUDGET_MS);
    assert.equal(voxHelpFacts.voiceBudgetMs, WORKER_VOICE_BUDGET_MS);
    assert.equal(voxHelpFacts.historyTurns, WORKER_HISTORY_TURNS);
    assert.equal(voxHelpFacts.maxKb * 1024, CLIENT_AGENT_TEST_MAX_BYTES);
    assert.deepEqual(voxHelpFacts.ports, ALLOWED_PORTS);
    assert.deepEqual(voxHelpFacts.modes, CLIENT_AGENT_MODES);
    assert.deepEqual(voxHelpFacts.languages, Object.keys(CLIENT_AGENT_TEST_QUESTIONS));
    assert.equal(voxHelpFacts.testQuestions, CLIENT_AGENT_TEST_QUESTIONS);
  });

  await test("the request the test route REALLY sends matches the page", async () => {
    const seen: { url?: string; headers?: Record<string, string>; body?: string; opts?: { timeoutMs?: number; maxBytes?: number } } = {};
    const fakeFetch: TestFetch = async (url, init, opts) => {
      seen.url = url;
      seen.headers = init.headers as Record<string, string>;
      seen.body = String(init.body);
      seen.opts = opts;
      return { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ [RESPONSE_FIELD]: "ok" })) };
    };
    const secret = EXAMPLE_SECRET;
    const r = await runClientAgentTest({ url: EXAMPLE_AGENT_URL, secret, language: "fr" }, { fetch: fakeFetch });
    assert.equal(r.ok, true);
    assert.deepEqual(Object.keys(seen.headers!).sort(), ["Content-Type", voxHelpFacts.header, "User-Agent"].sort(), "exactly the three headers the page names");
    assert.equal(seen.headers!["User-Agent"], voxHelpFacts.userAgent);
    assert.equal(seen.headers!["Content-Type"], "application/json");
    assert.equal(seen.headers![voxHelpFacts.header], createHmac("sha256", secret).update(seen.body!).digest("hex"), "hex HMAC-SHA256 of the raw body");
    const body = JSON.parse(seen.body!) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body), [...voxHelpFacts.fields], "same fields, same order");
    // The test's own shape, as the page states it (§ 8): turn 0, empty caller_said and history.
    assert.equal(body.turn_id, 0);
    assert.equal(body.caller_said, "");
    assert.deepEqual(body.history, []);
    assert.equal(body.question, voxHelpFacts.testQuestions.fr);
    assert.match(String(body.call_id), new RegExp(`^[0-9a-f]{${voxHelpFacts.callIdLength}}$`), "call id format");
    assert.equal(seen.opts?.timeoutMs, voxHelpFacts.leadBudgetMs);
    assert.equal(seen.opts?.maxBytes, voxHelpFacts.maxKb * 1024);
    assert.deepEqual(Object.keys(JSON.parse(clientAgentTestBody("en"))), [...voxHelpFacts.fields]);
  });

  await test("the answer field is the one the code reads", () => {
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ [RESPONSE_FIELD]: "x" }))), true);
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ [RESPONSE_FIELD]: "  " }))), false, "empty = failure");
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ text: "x" }))), false);
    assert.equal(hasAnswer(Buffer.from("not json")), false);
  });

  await test("history items: the keys and roles of the real request type", () => {
    const item = (exampleRequestBody("fr", words("fr")).history as { role: string; text: string }[])[0];
    assert.deepEqual(Object.keys(item), ["role", "text"]);
    // lib/tools/client-agent-help.ts exampleRequestBody mirrors worker src/client-agent.ts:48-51 ClientAgentTurn { role: 'user' | 'agent'; text }.
    assert.deepEqual((exampleRequestBody("fr", words("fr")).history as { role: string }[]).map((x) => x.role), ["user", "agent"]);
  });

  // The worker-only values (hold, voice budget, history, size) are pinned to
  // the worker by their owners (contract-facts.ts via vox-pages.test.ts, and
  // agent-help-page.test.ts): this page only proves it shows those modules' values.
  await test("worker-mirrored values come from their one owner", () => {
    assert.equal(voxHelpFacts.holdMs, VOX_HOLD_MS);
    assert.equal(voxHelpFacts.holdMs / 1000, VOX_LIMITS.holdSeconds);
    assert.equal(voxHelpFacts.voiceBudgetMs / 1000, VOX_LIMITS.voiceSeconds);
    assert.equal(voxHelpFacts.leadBudgetMs / 1000, VOX_LIMITS.leadSeconds);
    assert.equal(voxHelpFacts.historyTurns, VOX_CONTRACT.historyTurns);
    assert.equal(voxHelpFacts.callIdLength, VOX_CONTRACT.callIdHex);
    assert.equal(voxHelpFacts.header, VOX_CONTRACT.header);
    assert.equal(WORKER_HISTORY_TURNS, VOX_CONTRACT.historyTurns);
  });

  await test("the Tester rate limit is the route's", () => {
    const src = read("app/api/dashboard/connectors/[id]/test/route.ts");
    const m = src.match(/createRateLimiter\(\{ limit: (\d+), windowMs: (\d+) \* 60_000 \}\)/);
    assert.ok(m, "the route's limiter line");
    assert.deepEqual({ count: Number(m![1]), minutes: Number(m![2]) }, TEST_RATE_LIMIT);
    // The test signs with the agent's secret (lib/connectors/write.ts testConnector).
    assert.match(read("lib/connectors/write.ts"), /runClientAgentTest\(\{ url, secret: openStoredSecret\("client_agent", stored\), language: lang, mode \}\)/);
  });

  // ── 2. Copy: parity, no retyped constant, real names only ──────────────────
  const allowedCode = new Set<string>([
    ...voxHelpFacts.fields,
    "role",
    "text",
    "user",
    "agent",
    voxHelpFacts.responseField,
    "https://",
    "POST",
    "JSON.parse",
    "Content-Type: application/json",
    "{header}",
    "{field}",
    "User-Agent: {ua}",
  ]);
  await test("fr/en parity and shape of the help copy", () => {
    const keys = (l: VoxLocale) => flat(help(l)).map(([k]) => k).sort();
    assert.deepEqual(keys("en"), keys("fr"));
    for (const l of VOX_LOCALES) {
      assert.deepEqual(Object.keys(help(l).request.fields), [...voxHelpFacts.fields], `${l}: one row per real field, same order`);
      assert.deepEqual(Object.keys(help(l).address.modes), [...voxHelpFacts.modes], `${l}: the real modes`);
      assert.deepEqual(Object.keys(help(l).toc), [...HELP_SECTIONS], `${l}: toc = sections`);
    }
    assert.equal(VOX_PATHS.help, "/aide");
  });
  await test("the copy never retypes a contract constant", () => {
    for (const l of VOX_LOCALES) assert.deepEqual(retypeOffenders(flat(help(l)), voxHelpFacts), [], l);
    for (const f of ["app/vox-site/[locale]/aide/HelpContent.tsx", "app/vox-site/[locale]/aide/page.tsx"]) {
      const src = read(f);
      assert.doesNotMatch(src, /X-Tamara|Tamara-Voice|\b(1500|2000|2500|8443|65536)\b|"call_id"|"answer"/, `${f}: no literal contract value`);
    }
  });
  await test("every code word in the copy is a real contract name", () => {
    for (const l of VOX_LOCALES) assert.deepEqual(codeWordOffenders(flat(help(l)), allowedCode), [], l);
  });
  await test("no other site, no connector promise, no superlative, no ms", () => {
    for (const l of VOX_LOCALES) {
      const all = flat(help(l)).map(([, v]) => v).join("\n");
      assert.doesNotMatch(all, OTHER_SITES, l);
      assert.doesNotMatch(all, CONNECTORS, l);
      assert.doesNotMatch(all, /\b(ms|millisec)/i, l);
    }
  });

  // ── 3. The rendered page, per locale ───────────────────────────────────────
  for (const l of VOX_LOCALES) {
    await test(`${l}: renders the contract from the code`, () => {
      const html = render(l);
      assert.doesNotMatch(html, /Vox\.help\.|MISSING_MESSAGE/);
      assert.deepEqual(contractOffenders(html, l, voxHelpFacts), []);
    });
    await test(`${l}: one h1, a table of contents whose links land on sections`, () => {
      const html = render(l);
      assert.equal(html.match(/<h1\b/g)?.length, 1);
      assert.ok(html.includes(`>${help(l).title}</h1>`));
      const links = [...html.matchAll(/<a href="#([a-z]+)"/g)].map((m) => m[1]);
      assert.deepEqual(links, [...HELP_SECTIONS]);
      for (const id of HELP_SECTIONS) {
        assert.match(html, new RegExp(`<section id="${id}" aria-labelledby="${id}-title"`));
        assert.match(html, new RegExp(`<h2 id="${id}-title"[^>]*>${help(l).toc[id].replace(/'/g, "'")}</h2>`));
      }
    });
    await test(`${l}: only the contract's limits as durations; mock values only`, () => {
      const t = text(render(l));
      const secs = new Set([...t.matchAll(/\d+(?:[.,]\d+)?\s?s\b/g)].map((m) => m[0]));
      assert.deepEqual([...secs].sort(), [formatSeconds(l, VOX_HOLD_MS), formatSeconds(l, WORKER_VOICE_BUDGET_MS), formatSeconds(l, CLIENT_AGENT_TEST_BUDGET_MS)].sort());
      assert.doesNotMatch(t, /\d\s?ms\b/);
      for (const u of t.match(/https?:\/\/[^\s"<]+/g) ?? []) assert.equal(u, EXAMPLE_AGENT_URL, `only the mock address: ${u}`);
      assert.ok(t.includes(EXAMPLE_SECRET) && EXAMPLE_SECRET.startsWith("mock-secret-"), "mock secret");
      assert.doesNotMatch(t, OTHER_SITES);
      assert.doesNotMatch(t, CONNECTORS);
    });
    await test(`${l}: the worked signature is the real HMAC of the body as sent`, () => {
      const html = render(l);
      const raw = voxRawBody(l, words(l));
      assert.equal(raw, JSON.stringify(exampleRequestBody(l, words(l))), "compact, as sent");
      const hex = createHmac("sha256", EXAMPLE_SECRET).update(raw).digest("hex");
      assert.ok(html.includes(`body   = ${raw}`));
      assert.ok(html.includes(`${voxHelpFacts.header}: ${hex}`));
    });
    await test(`${l}: the agent page excerpt never pictures a secret value`, () => {
      const html = render(l);
      const panel = html.slice(html.indexOf('class="vx-panel"'), html.indexOf("</section>", html.indexOf('class="vx-panel"')));
      assert.ok(panel.includes(help(l).test.rows.secretValue) && panel.includes(help(l).test.rows.secretAction));
      assert.doesNotMatch(panel, /whsec|•|\*\*\*/);
    });
  }

  // ── 4. The Node example runs for real (offline, 127.0.0.1) ─────────────────
  await test("example server: refuses to start without the secret; checks every request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vox-help-example-"));
    const file = join(dir, "server.mjs");
    const sw = { ...words("en"), secretComment: "s", logicComment: "l", runComment: "r" };
    writeFileSync(file, voxServerText(sw, "en"));
    const run = (env: Record<string, string>) =>
      spawn(process.execPath, [file], { env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] as const });
    try {
      const noSecret = run({});
      const code = await new Promise<number | null>((r) => noSecret.on("exit", (c: number | null) => r(c)));
      assert.equal(code, 1);
      const port = await new Promise<number>((r) => {
        const s = createNetServer().listen(0, "127.0.0.1", () => {
          const p = (s.address() as { port: number }).port;
          s.close(() => r(p));
        });
      });
      const srv = run({ AGENT_SECRET: EXAMPLE_SECRET, PORT: String(port) });
      try {
        const url = `http://127.0.0.1:${port}/ask`;
        const body = voxRawBody("en", words("en"));
        let up = false;
        for (let i = 0; i < 50 && !up; i++) {
          try {
            await fetch(url, { method: "GET" });
            up = true;
          } catch {
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        assert.ok(up, "example server listening");
        const post = (sig?: string) =>
          fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(sig === undefined ? {} : { [voxHelpFacts.header]: sig }) }, body });
        const ok = await post(createHmac("sha256", EXAMPLE_SECRET).update(body).digest("hex"));
        assert.equal(ok.status, 200);
        const reply = Buffer.from(await ok.arrayBuffer());
        assert.equal(hasAnswer(reply), true, "the reply passes the code's own check");
        assert.equal((JSON.parse(reply.toString()) as Record<string, string>)[RESPONSE_FIELD], words("en").answer);
        assert.equal((await post()).status, 401, "unsigned");
        assert.equal((await post(createHmac("sha256", "other").update(body).digest("hex"))).status, 401, "wrong secret");
      } finally {
        srv.kill();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ── 4b. V10: the holding line, the verify scripts, the Test outcomes ───────
  await test("the holding line's words are the worker's, for every call language", () => {
    // Worker src/agent-webhook.ts:43 STALL at main 7643fb5 (not importable: pinned here).
    assert.deepEqual({ ...VOX_HOLD_LINES }, { fr: "Un instant, je vérifie.", en: "One moment, let me check.", he: "רגע אחד, אני בודקת." });
    assert.equal(voxHelpFacts.holdLines, VOX_HOLD_LINES);
    assert.deepEqual(Object.keys(VOX_HOLD_LINES).sort(), [...voxHelpFacts.languages].sort(), "one line per call language");
  });

  const verifyWords = { runComment: "r", fnComment: "f", headerComment: "h", workedComment: "w" };
  const py = spawnSync("python3", ["--version"], { encoding: "utf8" });
  const hasPython = py.status === 0;
  for (const l of VOX_LOCALES) {
    await test(`${l}: the verify scripts run: ok on the worked example, mismatch on a tampered one`, () => {
      const dir = mkdtempSync(join(tmpdir(), "vox-help-verify-"));
      try {
        const hex = createHmac("sha256", EXAMPLE_SECRET).update(voxRawBody(l, words(l))).digest("hex");
        const node = voxVerifyNodeText(l, words(l), verifyWords);
        const python = voxVerifyPythonText(l, words(l), verifyWords);
        for (const src of [node, python]) assert.ok(src.includes(`"${hex}"`) && src.includes(`"${EXAMPLE_SECRET}"`), "worked values");
        assert.ok(node.includes(`req.headers["${voxHelpFacts.header.toLowerCase()}"]`) && python.includes(`request.headers["${voxHelpFacts.header}"]`), "the real header");
        const tamper = (src: string) => src.replace(`"${hex}"`, `"${hex.slice(0, -1)}${hex.endsWith("0") ? "1" : "0"}"`);
        const runNode = (src: string) => {
          writeFileSync(join(dir, "verify.mjs"), src);
          return spawnSync(process.execPath, [join(dir, "verify.mjs")], { encoding: "utf8" });
        };
        const ok = runNode(node);
        assert.equal(ok.status, 0, ok.stderr);
        assert.equal(ok.stdout.trim(), "ok");
        const bad = runNode(tamper(node));
        assert.equal(bad.status, 1);
        assert.equal(bad.stdout.trim(), "mismatch");
        if (hasPython) {
          const runPy = (src: string) => {
            writeFileSync(join(dir, "verify.py"), src);
            return spawnSync("python3", ["-I", join(dir, "verify.py")], { encoding: "utf8" });
          };
          const pok = runPy(python);
          assert.equal(pok.status, 0, pok.stderr);
          assert.equal(pok.stdout.trim(), "ok");
          const pbad = runPy(tamper(python));
          assert.equal(pbad.status, 1);
          assert.equal(pbad.stdout.trim(), "mismatch");
        }
        // Always (python3 or not): the Python literal decodes to the exact bytes
        // signed, and its HMAC is the worked one (a pure-logic equivalence).
        const lit = python.match(/^raw_body = ("(?:[^"\\]|\\.)*")\.encode\("utf-8"\)$/m);
        assert.ok(lit, "raw_body literal");
        assert.equal(createHmac("sha256", EXAMPLE_SECRET).update(Buffer.from(JSON.parse(lit![1]) as string, "utf8")).digest("hex"), hex);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
  console.log(`    (python3 ${hasPython ? "found: verify.py RUN" : "absent: verify.py checked by its literal's HMAC only"})`);

  await test("Test outcomes: every reason the test route returns, provoked for real", async () => {
    const seen = new Set<string>();
    const run = async (url: string, f: TestFetch) => {
      const r = await runClientAgentTest({ url, secret: EXAMPLE_SECRET, language: "fr" }, { fetch: f });
      seen.add(r.ok ? "ok" : r.reason);
    };
    const reply = (status: number, body: string): TestFetch => async () => ({ status, headers: {}, body: Buffer.from(body) });
    const thrown = (code: string): TestFetch => async () => {
      throw new SafeUrlError(code as never);
    };
    await run(EXAMPLE_AGENT_URL, reply(200, JSON.stringify({ [RESPONSE_FIELD]: "x" })));
    await run("", reply(200, "{}"));
    await run(EXAMPLE_AGENT_URL, thrown("blocked_address"));
    await run(EXAMPLE_AGENT_URL, thrown("timeout"));
    await run(EXAMPLE_AGENT_URL, reply(500, ""));
    await run(EXAMPLE_AGENT_URL, reply(200, "{}"));
    await run(EXAMPLE_AGENT_URL, thrown("too_large"));
    await run(EXAMPLE_AGENT_URL, async () => {
      throw new Error("socket hang up");
    });
    assert.deepEqual([...seen].sort(), ["ok", ...TEST_REASONS].sort(), "the provoked set = the reasons the help lists");
    for (const r of TEST_REASONS) assert.deepEqual(testOutcome(200, { ok: false, reason: r }), { kind: "failed", reason: r });
    assert.deepEqual(testOutcome(429, { error: "rate_limited" }), { kind: "refused", refused: "rate_limited" });
    assert.deepEqual(testOutcome(200, { ok: false, reason: "mutant" }), { kind: "failed", reason: "generic" });
    assert.deepEqual(TEST_OUTCOMES.map(testOutcomeId), ["ok", ...TEST_REASONS, "generic", "rate_limited"]);
  });

  for (const l of VOX_LOCALES) {
    await test(`${l}: the Test outcomes table shows the button's own sentences`, () => {
      const html = render(l);
      const ids = [...html.matchAll(/data-outcome="([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual(ids, TEST_OUTCOMES.map(testOutcomeId), "one row per outcome, in order");
      assert.deepEqual(Object.keys(help(l).test.outcomes), ids, `${l}: one "what to check" per outcome`);
      const V = VOX_MESSAGES[l].Vox as unknown as Record<string, unknown>;
      const at = (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], V) as string;
      for (const o of TEST_OUTCOMES) {
        const id = testOutcomeId(o);
        assert.ok(html.includes(`data-outcome-message="${id}">${at(testResultKey(o))}</span>`), `${l}: ${id} shows ${testResultKey(o)}`);
      }
    });
  }
  // #526 captures: the outcomes' "what to check" sentences were cut off at the
  // right edge (a one-line 9em meta column). They now wrap: the prose class on
  // every meta cell of that table, and a CSS rule that lets it wrap and, under
  // 900 px, take a full row.
  const proseCells = (html: string) => {
    const table = html.match(/<div class="vx:mt-4" data-fact="outcomes">([\s\S]*?)<\/table>/)?.[1] ?? "";
    const metas = [...table.matchAll(/<t[dh][^>]*class="(vx-spec__m[^"]*)"/g)].map((m) => m[1]);
    return { metas, rows: [...table.matchAll(/data-outcome="/g)].length };
  };
  const css = read("app/vox-site/vox.css");
  const proseCss = (text: string) => {
    const desk = /\.vx-spec \.vx-spec__m--prose \{[^}]*white-space: normal;[^}]*\}/.test(text);
    const narrow = /@media \(max-width: 56\.249rem\)[\s\S]*?\.vx-spec \.vx-spec__m--prose \{[^}]*grid-column: 1 \/ -1;[^}]*\}/.test(text);
    return desk && narrow;
  };
  for (const l of VOX_LOCALES) {
    await test(`${l}: the outcomes' "what to check" column wraps (no cut-off sentences)`, () => {
      const { metas, rows } = proseCells(render(l));
      assert.ok(rows > 0, "the outcomes table renders");
      assert.equal(metas.length, rows + 1, "a meta cell per row + the head");
      for (const m of metas) assert.match(m, /\bvx-spec__m--prose\b/, `${l}: every meta cell of the outcomes table wraps`);
    });
  }
  await test("the prose meta column wraps at every width (CSS), and its mutants fail", () => {
    assert.ok(proseCss(css), "vox.css: .vx-spec__m--prose wraps, and takes a full row under 900 px");
    assert.equal(proseCss(css.replace(/(\.vx-spec \.vx-spec__m--prose \{[^}]*)white-space: normal;/, "$1white-space: nowrap;")), false, "mutant: nowrap");
    assert.equal(proseCss(css.replace(/grid-column: 1 \/ -1;(\s*margin-block-start: 6px;\s*padding-block-start: 0;)/, "grid-column: -2;$1")), false, "mutant: kept in the auto column");
    const noProse = '<div class="vx:mt-4" data-fact="outcomes"><table><tr><th data-outcome="ok" class="vx-spec__m">x</th></tr></table>';
    assert.ok(proseCells(noProse).metas.every((m) => !/vx-spec__m--prose/.test(m)), "mutant: a table without the prose class is seen");
  });
  await test("a failed test reads in the error tone on the agent page, as in the wizard (#526 captures)", () => {
    const editor = read("components/vox/AgentEditor.tsx");
    const wizard = read("components/vox/AgentWizard.tsx");
    const tone = /className=\{(?:testFailed|failed) \? "vx-editor__status vx-editor__status--error" : "vx-editor__status"\}/;
    assert.match(editor, /const testFailed = e\.test !== null && e\.test !== "running" && e\.test\.kind !== "ok";/);
    assert.match(editor, tone, "the agent page's test line takes the error tone on failure");
    assert.match(wizard, tone, "the wizard's test line takes the error tone on failure");
    assert.doesNotMatch(editor.replace('className={testFailed ? "vx-editor__status vx-editor__status--error" : "vx-editor__status"}', 'className="vx-editor__status"'), tone, "mutant: a plain test line is caught");
  });
  // VP fact-check (#526): what callers hear is told word for word, from the
  // worker's mirrors (holding line, voice-mode apology), never retyped.
  const callerCopy = (l: (typeof VOX_LOCALES)[number]) =>
    (VOX_MESSAGES[l].Vox as unknown as { start: { caller: { hold: string; late: string } } }).start.caller;
  const callerOffenders = (l: (typeof VOX_LOCALES)[number], c: { hold: string; late: string }) => {
    const out: string[] = [];
    if (!c.hold.includes("{holdLine}")) out.push("hold: no {holdLine}");
    if (!c.late.includes("{apology}")) out.push("late: no {apology}");
    for (const line of [...Object.values(VOX_HOLD_LINES), ...Object.values(VOX_APOLOGY_LINES)])
      if (c.hold.includes(line) || c.late.includes(line)) out.push(`retyped: ${line}`);
    if (/à chaque fois|every time/i.test(c.hold)) out.push("hold: claims every time");
    return out;
  };
  for (const l of VOX_LOCALES) {
    await test(`${l}: /aide/demarrer tells callers' words from the worker's mirrors`, () => {
      assert.deepEqual(callerOffenders(l, callerCopy(l)), []);
      assert.equal(VOX_APOLOGY_LINES[l].length > 0, true);
    });
  }
  // VP / tamaraVlad (#526): a vox owner gets no recap (no owner channel), so a
  // lead-mode timeout always "notes the request"; vox never offers to take a message.
  const TAKE_MESSAGE = /prendre un message|prend un message|take a message|takes a message/i;
  const offersMessage = (tree: unknown): string[] => {
    const out: string[] = [];
    const walk = (v: unknown, at: string) => {
      if (typeof v === "string") { if (TAKE_MESSAGE.test(v)) out.push(at); }
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, at ? `${at}.${k}` : k);
    };
    walk(tree, "");
    return out;
  };
  for (const l of VOX_LOCALES) {
    await test(`${l}: no vox string offers to take a message; the late case points to the call log`, () => {
      assert.deepEqual(offersMessage(VOX_MESSAGES[l]), []);
      assert.match(callerCopy(l).late, /<calls>[^<]+<\/calls>/, "the call log is linked");
    });
  }
  await test("take-a-message mutant is caught", () => {
    assert.deepEqual(offersMessage({ Vox: { x: "Tamara propose de prendre un message." } }), ["Vox.x"]);
  });
  await test("caller words: mutants (retyped line, lost placeholder, 'every time') are caught", () => {
    const c = callerCopy("fr");
    assert.ok(callerOffenders("fr", { ...c, late: c.late.replace("{apology}", VOX_APOLOGY_LINES.fr) }).length > 0);
    assert.ok(callerOffenders("fr", { ...c, hold: c.hold.replace("{holdLine}", "") }).length > 0);
    assert.ok(callerOffenders("fr", { ...c, hold: `${c.hold} à chaque fois` }).length > 0);
  });
  await test("one mapping: the agent page and the wizard use testResultKey, nobody retypes it", () => {
    for (const f of ["components/vox/AgentEditor.tsx", "components/vox/AgentWizard.tsx"]) {
      const src = read(f);
      assert.match(src, /t\(testResultKey\(/, `${f}: the shared mapping`);
      assert.doesNotMatch(src, /account\.agent\.testResult\.|account\.agent\.refused\.\$\{/, `${f}: no retyped mapping`);
    }
    assert.doesNotMatch(read("app/vox-site/[locale]/aide/HelpContent.tsx"), /account\.agent\.(testResult|refused)/, "the help imports the mapping");
  });

  // ── 5. Mutation proofs ─────────────────────────────────────────────────────
  await test("mutants: a changed constant breaks the page pin", () => {
    const mutants: [string, Partial<VoxHelpFacts>][] = [
      ["header", { header: "X-Mutant-Signature" }],
      ["user agent", { userAgent: "Mutant/9.9" }],
      ["field renamed", { fields: CLIENT_AGENT_REQUEST_FIELDS.map((f) => (f === "call_id" ? "callid" : f)) }],
      ["field added", { fields: [...CLIENT_AGENT_REQUEST_FIELDS, "extra"] }],
      ["lead budget", { leadBudgetMs: 3000 }],
      ["voice budget", { voiceBudgetMs: 1800 }],
      ["hold", { holdMs: 700 }],
      ["size", { maxKb: 32 }],
      ["ports", { ports: [443] }],
      ["history", { historyTurns: 8 }],
      ["call id length", { callIdLength: 12 }],
      ["answer field", { responseField: "reply" }],
      ["languages", { languages: ["fr", "en", "de"] }],
      ["rate", { testRate: { count: 3, minutes: 10 } }],
      ["hold line", { holdLines: { ...VOX_HOLD_LINES, fr: "Patientez." } }],
    ];
    const real = render("fr");
    const quiet = console.error;
    console.error = () => {}; // a renamed field has no copy: the translator logs it
    try {
      for (const [name, patch] of mutants) {
        const f = { ...voxHelpFacts, ...patch } as VoxHelpFacts;
        // The page as it is fails the changed constant (what a contract change without the page would do)…
        assert.ok(contractOffenders(real, "fr", f).length > 0, `mutant "${name}" caught on the real page`);
        // …and a page rendered from the mutant fails the code's facts.
        assert.ok(contractOffenders(render("fr", f), "fr", voxHelpFacts).length > 0, `mutant "${name}" page caught`);
      }
    } finally {
      console.error = quiet;
    }
    // A request field with no copy row is caught by the parity test's own check.
    assert.notDeepEqual(Object.keys(help("fr").request.fields), [...CLIENT_AGENT_REQUEST_FIELDS, "extra"]);
  });
  await test("mutants: retyped constants and unknown code words are caught", () => {
    for (const v of ["Signez avec X-Tamara-Signature", "sous 2,5 s", "under 2.5 s", "après 1500", "64 Ko", "port 8443", "les 6 derniers", "16 caractères", "5 tests", "Tamara-Voice/1.0"]) {
      assert.equal(retypeOffenders([["x", v]], voxHelpFacts).length > 0, true, `retype mutant "${v}"`);
    }
    assert.deepEqual(retypeOffenders([["example.answer", "Livraison 4812 sous 6 jours"]], voxHelpFacts), [], "the mock conversation is free text");
    for (const v of ["<c>callid</c>", "<c>reply</c>", "<c>X-Signature</c>"]) assert.equal(codeWordOffenders([["x", v]], allowedCode).length, 1, `code word mutant ${v}`);
    assert.match("Branchez votre workflow n8n", CONNECTORS);
    assert.match("voir aitamara.com", OTHER_SITES);
  });

  if (failed) {
    console.error(`vox-help: ${failed} failed`);
    process.exit(1);
  }
  console.log("vox-help: all assertions passed");
}

void main();
