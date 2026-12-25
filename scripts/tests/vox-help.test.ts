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
import { AGENT_REACH_LIMIT } from "../../lib/connectors/agent-reach-policy";
import { supportWhatsappUrl } from "../../lib/support-contact";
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
import { EXAMPLE_TEST_MS, TEST_OUTCOMES, formatTestSeconds, testOutcomeId, testResultMessage } from "../../components/vox/test-result";
import { TEST_REASONS, connectorRequests, testOutcome } from "../../lib/connectors/client/connector-requests";
import { SafeUrlError } from "../../lib/net/safe-url";
import { VOX_MESSAGES, voxMessages, voxT } from "../../components/vox/i18n";
import { StartAskUs, VOX_WRITE_TO_US_KEYS, VOX_WRITE_TO_US_VARIANTS } from "../../components/vox/SupportSentence";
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
import { CLIENT_AGENT_BUDGET_MS } from "../../lib/tools/client-agent-budgets";
import { CLIENT_AGENT_MODES } from "../../lib/tools/contract";
import { EDITABLE_HOLD } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReturnType<typeof createElement>;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const render = (locale: VoxLocale, facts: VoxHelpFacts = voxHelpFacts) =>
  decode(renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(HelpContent, { locale, facts, supportEmail: null, supportUrl: null }))));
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
  // The answer field is named on /aide in its response paragraph (not the legacy one); the sample servers that return it
  // (`JSON.stringify({ answer })`) live on /aide/demarrer since task A (VP 13/12), checked by vox-infotip.
  need(`answer field ${f.responseField}`, /data-fact="response-body"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0].includes(`>${f.responseField}</code>`) ?? false);
  need(`ok status ${f.okStatus}`, t.includes(`${f.okStatus} `));
  need(`greeting turn ${f.greetingTurn}`, html.includes(`turn_id</code> ${locale === "fr" ? "à " : ""}${f.greetingTurn}`));
  need("links to /fonctionnement", [VOX_ANCHORS.modes, VOX_ANCHORS.contract, VOX_ANCHORS.timing].every((a) => html.includes(`href="/${locale}${VOX_PATHS.how}#${a}"`)));
  for (const m of f.modes) need(`mode ${m}`, html.includes(`data-mode="${m}"`));
  need("test question", t.includes(f.testQuestions[locale]));
  // V10: the legacy response field, and the Hebrew caller's language.
  need(`legacy field ${f.legacyResponseField}`, /data-fact="legacy-field"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0].includes(`>${f.legacyResponseField}</code>`) === true);
  need(`hebrew ${f.hebrewLanguage}`, new RegExp(`>${f.hebrewLanguage}</code> ?(si l.appelant|if the caller)`).test(html) && f.languages.includes(f.hebrewLanguage));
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
    // #528: the ONE per-mode budget file; the old exports are the same numbers.
    assert.equal(voxHelpFacts.leadBudgetMs, CLIENT_AGENT_BUDGET_MS.lead);
    assert.equal(voxHelpFacts.voiceBudgetMs, CLIENT_AGENT_BUDGET_MS.voice);
    assert.equal(CLIENT_AGENT_TEST_BUDGET_MS, CLIENT_AGENT_BUDGET_MS.lead);
    assert.equal(WORKER_VOICE_BUDGET_MS, CLIENT_AGENT_BUDGET_MS.voice);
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
    // The legacy field (help.response.legacy): read only when the answer field is absent.
    assert.equal(voxHelpFacts.legacyResponseField, "reply");
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ [voxHelpFacts.legacyResponseField]: "x" }))), true, "legacy accepted");
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ [voxHelpFacts.legacyResponseField]: "  " }))), false);
    assert.equal(hasAnswer(Buffer.from(JSON.stringify({ [RESPONSE_FIELD]: "", [voxHelpFacts.legacyResponseField]: "x" }))), false, "a string answer wins, even empty");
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
    // The route consumes the ONE agent budget (shared with the vox microphone test).
    const src = read("app/api/dashboard/connectors/[id]/test/route.ts");
    assert.match(src, /verdict = await consumeRateLimit\(\{ \.\.\.AGENT_REACH_LIMIT, accountId: gate\.actor\.userId \}\)/, "the route's limiter line");
    assert.deepEqual({ count: AGENT_REACH_LIMIT.perAccount, minutes: AGENT_REACH_LIMIT.windowMs / 60_000 }, TEST_RATE_LIMIT);
    assert.deepEqual(TEST_RATE_LIMIT, { count: 10, minutes: 10 });
    // The test signs with the agent's secret (lib/connectors/write.ts testConnector).
    assert.match(read("lib/connectors/write.ts"), /runClientAgentTest\(\s*\{ url, secret: openStoredSecret\("client_agent", stored\), language: lang, mode, \.\.\.\(demoQuestion \? \{ question: demoQuestion \} : \{\}\) \},/);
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
    "{legacy}",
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
      // + the test's EXAMPLE time (help.test.pass / the ok row), shown as an example.
      assert.deepEqual(
        [...secs].sort(),
        [formatSeconds(l, VOX_HOLD_MS), formatSeconds(l, CLIENT_AGENT_BUDGET_MS.voice), formatSeconds(l, CLIENT_AGENT_BUDGET_MS.lead), formatTestSeconds(EXAMPLE_TEST_MS, l)!].sort(),
      );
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
    // Worker src/agent-webhook.ts:44-46 STALL at main f347e59 (not importable: pinned here).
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
    // The route's Retry-After becomes the wait in the sentence (rounded up); unreadable = the sentence without a time.
    const limited = (h: string | null) => testResultMessage(testOutcome(429, { error: "rate_limited" }, h), "fr");
    assert.deepEqual(limited("241"), { key: "account.agent.testWait", values: { minutes: "5" } });
    assert.deepEqual(limited("1"), { key: "account.agent.testWait", values: { minutes: "1" } });
    const waitCopy = (l: "fr" | "en") => (VOX_MESSAGES[l].Vox as unknown as { account: { agent: { testWait: string } } }).account.agent.testWait;
    assert.equal(waitCopy("fr").replace("{minutes}", "5"), "Vous avez fait beaucoup de tests en quelques minutes. Réessayez dans 5 min.");
    assert.equal(waitCopy("en").replace("{minutes}", "5"), "You have run many tests in a few minutes. Try again in 5 min.");
    // Through the real request the two screens (agent page, wizard) share.
    const viaRoute = async (headers: Record<string, string>) =>
      (await connectorRequests(async () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers })).testRecorded("c-mock")).outcome;
    assert.deepEqual(await viaRoute({ "Retry-After": "241" }), { kind: "refused", refused: "rate_limited", retryMinutes: 5 });
    assert.deepEqual(await viaRoute({}), { kind: "refused", refused: "rate_limited" });
    for (const h of [null, "", "0", "soon", "-5"]) assert.deepEqual(limited(h), { key: "account.agent.refused.rate_limited" }, String(h));
    assert.deepEqual(testOutcome(404, {}, "60"), { kind: "refused", refused: "not_found" }, "a wait belongs to the rate limit only");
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
        const m = testResultMessage(o, l);
        const sentence = at(m.key).replace("{seconds}", m.values?.seconds ?? "{seconds}");
        assert.ok(html.includes(`data-outcome-message="${id}">${sentence}</span>`), `${l}: ${id} shows ${m.key}`);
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
    assert.match(editor, /const testFailed = e\.test !== null && typeof e\.test === "object" && e\.test\.kind !== "ok";/);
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
  // lead-mode timeout only says she can't check right now (GPT-Live says nothing more); the request is in the call log; vox never offers to take a message.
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
  await test("one mapping: the agent page and the wizard use testStateMessage, nobody retypes it", () => {
    for (const f of ["components/vox/AgentEditor.tsx", "components/vox/AgentWizard.tsx"]) {
      const src = read(f);
      assert.match(src, /testStateMessage\((?:w|e)\.test, locale\)/, `${f}: the shared mapping`);
      assert.doesNotMatch(src, /\btestResult\.[a-zA-Z_]|account\.agent\.refused\.\$\{/, `${f}: no retyped mapping`);
    }
    assert.doesNotMatch(read("app/vox-site/[locale]/aide/HelpContent.tsx"), /\btestResult\.[a-zA-Z_]|account\.agent\.refused/, "the help imports the mapping");
    // J3: the landing's public tester goes through the same file (publicTesterMessage).
    const tester = read("components/vox/AgentTester.tsx");
    assert.match(tester, /publicTesterMessage\(state, locale, sample\)/, "the tester: the shared mapping");
    assert.doesNotMatch(tester, /\btestResult\.[a-zA-Z_]|tryAgent\.refused\./, "the tester: no retyped mapping");
  });

  // ── 4c. V10 fact-check (VP): every behaviour sentence is the code's ──────────
  // Each sentence below was false; its source is named with file:line in the
  // copy's owner modules. Rendered text, FR + EN, interpolated facts only.
  const factText = (html: string, fact: string) => {
    const m = new RegExp(`data-fact="${fact}"[^>]*>([\\s\\S]*?)</p>`).exec(html);
    return m ? text(m[1]).trim() : "";
  };
  // Whitespace-free comparison (inline code chips add spaces around a word).
  const squash = (x: string) => x.replace(/\s+/g, "");
  // The waiting-phrase clause, the SAME on /aide and /aide/demarrer.
  const HOLD_CLAUSE: Record<VoxLocale, string> = {
    fr: "toujours la même dans une langue donnée, jamais deux tours de suite",
    en: "always the same in a given language, never on two turns in a row",
  };
  // The FIXED holding line plays only when Tamara lends her voice (worker src/holding-line.ts). In
  // "lead" the voice may say a few words of her own while she asks (GPT-Live does on most turns:
  // worker src/gpt-live.ts LIVE_HAND_OVER_BLOCK), so no « none ». The SAME sentence on both pages.
  const LEAD_NO_HOLD: Record<VoxLocale, string> = {
    fr: "Quand Tamara mène, elle peut dire un mot d'attente pendant qu'elle interroge votre agent.",
    en: "When Tamara leads, she may say a few words while she asks your agent.",
  };
  const MUST: Record<VoxLocale, Record<string, string>> = {
    fr: {
      idempotent: "La même requête signée peut arriver deux fois (une nouvelle tentative si la connexion a été coupée) : traitez-la de façon idempotente sur call_id + turn_id.",
      "signature-only": "La signature n'est envoyée que si un secret est défini (c'est toujours le cas pour un agent créé sur Vox Tamara).",
      "legacy-field": "Le champ historique reply est encore accepté si answer est absent.",
    },
    en: {
      idempotent: "The same signed request can arrive twice (a retry if the connection was cut): handle it idempotently on call_id + turn_id.",
      "signature-only": "The signature is only sent when a secret is set (always the case for an agent created on Vox Tamara).",
      "legacy-field": "The legacy reply field is still accepted if answer is absent.",
    },
  };
  /** The V10 sentences a rendered help page must carry, with these facts. */
  const v10Offenders = (html: string, l: VoxLocale, f: VoxHelpFacts): string[] => {
    const out: string[] = [];
    const need = (what: string, ok: boolean) => (ok ? null : out.push(what));
    const t = text(html);
    const voice = formatSeconds(l, f.voiceBudgetMs);
    const lead = formatSeconds(l, f.leadBudgetMs);
    const hold = formatSeconds(l, f.holdMs);
    const example = formatTestSeconds(EXAMPLE_TEST_MS, l)!;
    // 2 + 7: the pass sentence, per mode, with the marked example time.
    const pass = factText(html, "test-pass");
    need("pass: both budgets", pass.includes(`(${voice} ${l === "fr" ? "quand Tamara prête seulement sa voix" : "when Tamara only lends her voice"}, ${lead}`));
    need("pass: the example, marked", pass.includes(l === "fr" ? `par exemple «\u00a0Votre agent a répondu en ${example} sur cet essai.\u00a0»` : `for example "Your agent answered in ${example} on this try."`));
    // 3: the page's language.
    need("test body: page language", t.includes(l === "fr" ? "dans la langue de la page d'où vous lancez le test" : "in the language of the page you run the test from"));
    // 4 + 8: the limits.
    const limits = factText(html, "limits");
    need("limits: from the send", limits.includes(l === "fr" ? `Les limites de ${voice} et ${lead} partent de l'envoi de la requête et comprennent le réseau.` : `The ${voice} and ${lead} limits start when the request is sent and include the network.`));
    need("limits: no holding line in lead", limits.includes(LEAD_NO_HOLD[l]));
    need("limits: the holding line is the voice role's", limits.includes(l === "fr" ? `Quand Tamara prête sa voix et que votre agent n'a pas répondu après ${hold}, elle dit une courte phrase d'attente` : `When Tamara lends her voice and your agent has not answered after ${hold}, she says a short holding line`));
    need("limits: none settable", limits.includes(l === "fr" ? "Aucun délai ne se règle." : "No limit can be changed."));
    need("limits: hold clause", limits.includes(HOLD_CLAUSE[l]));
    // 5: the language field.
    need("language: hebrew else primary", t.includes(l === "fr" ? `Langue de l'appel : ${f.hebrewLanguage} si l'appelant parle hébreu, sinon la langue principale du compte (` : `The call's language: ${f.hebrewLanguage} if the caller speaks Hebrew, otherwise the account's main language (`));
    // 7: the timeout row. (The server sample's comment moved with the servers to /aide/demarrer
    //    (task A, VP 13/12): its word-for-word check lives in vox-infotip.test.ts.)
    const timeoutRow = /data-outcome="timeout"[\s\S]*?<\/tr>/.exec(html)?.[0] ?? "";
    need("timeout row: both budgets", text(timeoutRow).includes(voice) && text(timeoutRow).includes(lead));
    // B: the must-have contract lines, word for word.
    for (const [fact, line] of Object.entries(MUST[l])) need(`must-have ${fact}`, squash(factText(html, fact)) === squash(line.replace("reply", f.legacyResponseField).replace(/\banswer\b/, f.responseField)));
    // B: verbatim only with a voice engine; several phrases → the last one.
    const voiceRole = text(/data-mode="voice"[\s\S]*?<\/li>/.exec(html)?.[0] ?? "");
    need("word for word: engine condition", voiceRole.includes(l === "fr" ? "mot pour mot quand un moteur de voix est configuré" : "word for word when a voice engine is configured"));
    need("several phrases: only the last", voiceRole.includes(l === "fr" ? "seule la dernière part" : "only the last one is sent"));
    // B: a model instruction, not a guarantee.
    need("never invents: an instruction", t.includes(l === "fr" ? "a pour consigne de ne jamais inventer" : "is instructed never to invent the answer") && !/n'invente jamais|never makes/.test(t));
    return out;
  };
  for (const l of VOX_LOCALES) {
    await test(`${l}: the V10 sentences render the code's facts (VP fact-check)`, () => {
      assert.deepEqual(v10Offenders(render(l), l, voxHelpFacts), []);
    });
    await test(`${l}: the waiting phrase is told the same on /aide and /aide/demarrer`, () => {
      const V = VOX_MESSAGES[l].Vox as unknown as { help: { limits: { body: string } }; start: { caller: { hold: string }; steps: { number: { text: string } } } };
      assert.ok(V.help.limits.body.includes(HOLD_CLAUSE[l]), "/aide");
      assert.ok(V.start.caller.hold.includes(HOLD_CLAUSE[l]), "/aide/demarrer");
      assert.ok(V.help.limits.body.includes(LEAD_NO_HOLD[l]) && V.start.caller.hold.includes(LEAD_NO_HOLD[l]), "the lead sentence on both pages");
      assert.ok(V.start.caller.hold.includes("{holdLine}"), "the quoted line stays (VOX_HOLD_LINES)");
      // 1: a passed test is advised, not required (wizard-store.ts toNumber; AgentWizard "why" + next).
      assert.equal(
        V.start.steps.number.text,
        l === "fr"
          ? "Choisissez ensuite son numéro. Un test réussi est conseillé, pas obligatoire. Appelez-le : c'est votre agent qui vous répond."
          : "Then pick its number. A passed test is recommended, not required. Call it: your agent is the one who answers.",
      );
      assert.doesNotMatch(V.start.steps.number.text, /une fois le test réussi|once the test passes/i);
    });
  }
  await test("V10 mutants: each false sentence is caught", () => {
    const real = render("fr");
    const quiet = console.error;
    console.error = () => {};
    try {
      const mutants: [string, (h: string) => string][] = [
        ["account language", (h) => h.replace("dans la langue de la page d'où vous lancez le test", "dans la langue du compte")],
        ["a holding line in lead", (h) => h.replace("Quand Tamara mène, elle peut dire un mot d'attente", "Quand Tamara mène, elle dit la même phrase d'attente")],
        ["the holding line for every role", (h) => h.replace("Quand Tamara prête sa voix et que votre agent n'a pas répondu après", "Si votre agent n'a pas répondu après")],
        ["verbatim always", (h) => h.replace("mot pour mot quand un moteur de voix est configuré", "mot pour mot")],
        ["idempotency line lost", (h) => h.replace(/data-fact="idempotent"/, 'data-fact="x"')],
        ["signature line lost", (h) => h.replace("n'est envoyée que si un secret est défini", "est toujours envoyée")],
        ["never invents as a fact", (h) => h.replace("a pour consigne de ne jamais inventer", "n'invente jamais")],
        ["example unmarked", (h) => h.replace("par exemple «\u00a0", "«\u00a0")],
        ["one budget only", (h) => h.replace(/(data-outcome="timeout"[\s\S]*?)2\u00a0s/, "$1")],
      ];
      for (const [name, mutate] of mutants) assert.ok(v10Offenders(mutate(real), "fr", voxHelpFacts).length > 0, `mutant "${name}" caught`);
      // A changed budget reaches the copy: the page rendered from it fails the real facts.
      assert.ok(v10Offenders(render("fr", { ...voxHelpFacts, voiceBudgetMs: 1700 }), "fr", voxHelpFacts).length > 0, "mutant voice budget");
    } finally {
      console.error = quiet;
    }
  });
  await test("the test's time: rounded UP to 0.1 s, FR comma / EN dot; never a promise for calls", () => {
    const NB = String.fromCharCode(0xa0);
    for (const [ms, fr, en] of [[0, "0,0", "0.0"], [1, "0,1", "0.1"], [100, "0,1", "0.1"], [101, "0,2", "0.2"], [1800, "1,8", "1.8"], [1801, "1,9", "1.9"], [2500, "2,5", "2.5"], [12345, "12,4", "12.4"]] as const) {
      assert.equal(formatTestSeconds(ms, "fr"), `${fr}${NB}s`, `fr ${ms}`);
      assert.equal(formatTestSeconds(ms, "en"), `${en}${NB}s`, `en ${ms}`);
    }
    for (const bad of [-1, 1.5, NaN, null, undefined, "1800"]) assert.equal(formatTestSeconds(bad, "fr"), null, `no time for ${String(bad)}`);
    // Mutant: a rounding to nearest (1801 → 1,8) would understate the time.
    const nearest = (ms: number) => `${(Math.round(ms / 100) / 10).toFixed(1).replace(".", ",")}${NB}s`;
    assert.notEqual(nearest(1801), formatTestSeconds(1801, "fr"));
    // VP: one try is one measurement. No test-result sentence promises a time for calls.
    const PROMISE = /toujours|always|garanti|guarantee/i;
    for (const l of VOX_LOCALES) {
      const r: Record<string, string> = VOX_MESSAGES[l].Vox.testResult;
      for (const [k, v] of Object.entries(r)) assert.doesNotMatch(v, PROMISE, `${l} ${k}`);
      assert.ok(r.okTimed.includes("{seconds}") && r.okTimed.includes(l === "fr" ? "sur cet essai" : "on this try"), `${l}: okTimed = this try`);
    }
    assert.match("Votre agent répondra toujours en 1,8 s.", PROMISE, "mutant: a promise is caught");
  });

  // "Word for word" is only true with a voice engine (worker agent.ts:717-740 at f347e59):
  // every vox string that says it carries the condition (/aide, /fonctionnement, all).
  const VERBATIM = /mot pour mot|word for word|verbatim/i;
  const ENGINE = /moteur de voix|voice engine/i;
  const verbatimOffenders = (tree: unknown): string[] =>
    flat(tree).filter(([, v]) => VERBATIM.test(v) && !ENGINE.test(v)).map(([k]) => k);
  for (const l of VOX_LOCALES) {
    await test(`${l}: every vox "word for word" carries the voice-engine condition`, () => {
      const said = flat(VOX_MESSAGES[l]).filter(([, v]) => VERBATIM.test(v)).map(([k]) => k);
      assert.ok(said.includes("Vox.modes.voiceText") && said.some((k) => k.startsWith("Vox.help.")), `${l}: both pages say it`);
      assert.deepEqual(verbatimOffenders(VOX_MESSAGES[l]), []);
    });
  }
  await test("word-for-word mutant: an unconditional claim anywhere in the vox copy is caught", () => {
    const voiceText = (VOX_MESSAGES.fr.Vox as unknown as { modes: { voiceText: string } }).modes.voiceText;
    const mutant = { Vox: { modes: { voiceText: voiceText.replace(/ quand un moteur de voix est configuré ; sans moteur, le modèle a pour consigne de la répéter telle quelle/, "") } } };
    assert.deepEqual(verbatimOffenders(mutant), ["Vox.modes.voiceText"]);
  });

  await test("the holding-line clauses are not read as an editable holding line; an editable one still is", () => {
    for (const l of VOX_LOCALES) for (const v of [HOLD_CLAUSE[l], LEAD_NO_HOLD[l]]) assert.doesNotMatch(v, EDITABLE_HOLD, l);
    for (const v of ["la phrase d'attente est configurable", "a configurable hold phrase", "texte personnalisable"]) assert.match(v, EDITABLE_HOLD, v);
  });

  // ── 5. Mutation proofs ─────────────────────────────────────────────────────
  await test("mutants: a changed constant breaks the page pin", () => {
    const mutants: [string, Partial<VoxHelpFacts>][] = [
      ["header", { header: "X-Mutant-Signature" }],
      ["user agent", { userAgent: "Mutant/9.9" }],
      ["field renamed", { fields: CLIENT_AGENT_REQUEST_FIELDS.map((f) => (f === "call_id" ? "callid" : f)) }],
      ["field added", { fields: [...CLIENT_AGENT_REQUEST_FIELDS, "extra"] }],
      ["lead budget", { leadBudgetMs: 3000 }],
      ["voice budget", { voiceBudgetMs: 1700 }], // not 1800: "1,8 s" is the test example on the page
      ["hold", { holdMs: 700 }],
      ["size", { maxKb: 32 }],
      ["ports", { ports: [443] }],
      ["history", { historyTurns: 8 }],
      ["call id length", { callIdLength: 12 }],
      ["answer field", { responseField: "reply" }],
      ["languages", { languages: ["fr", "en", "de"] }],
      ["rate", { testRate: { count: 3, minutes: 10 } }],
      ["hold line", { holdLines: { ...VOX_HOLD_LINES, fr: "Patientez." } }],
      ["legacy field", { legacyResponseField: "message" }],
      ["hebrew language", { hebrewLanguage: "iw" }],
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
    for (const v of ["Signez avec X-Tamara-Signature", "sous 2,5 s", "under 2.5 s", "après 1500", "64 Ko", "port 8443", "les 6 derniers", "16 caractères", `${TEST_RATE_LIMIT.count} tests`, "Tamara-Voice/1.0"]) {
      assert.equal(retypeOffenders([["x", v]], voxHelpFacts).length > 0, true, `retype mutant "${v}"`);
    }
    assert.deepEqual(retypeOffenders([["example.answer", "Livraison 4812 sous 6 jours"]], voxHelpFacts), [], "the mock conversation is free text");
    for (const v of ["<c>callid</c>", "<c>reply</c>", "<c>X-Signature</c>"]) assert.equal(codeWordOffenders([["x", v]], allowedCode).length, 1, `code word mutant ${v}`);
    assert.match("Branchez votre workflow n8n", CONNECTORS);
    assert.match("voir aitamara.com", OTHER_SITES);
  });

  // ── VP 05/12 + 07/12: no « écrivez-nous » without a contact ────────────
  // The 4 states: none / WhatsApp only / e-mail only / both. Mock values only.
  const MAIL = "support@example.test";
  const PHONE = "15550000000";
  const WRITE = /[ée]crivez-nous|write to us/i;
  const STATES = [
    { name: "none", email: null, phone: null },
    { name: "WhatsApp only", email: null, phone: PHONE },
    { name: "e-mail only", email: MAIL, phone: null },
    { name: "both", email: MAIL, phone: PHONE },
  ] as const;
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const T = { fr: "Le test n'a pas abouti de notre côté. Relancez-le dans un instant.", en: "The test did not go through on our side. Run it again in a moment." }[l];
    const subject = encodeURIComponent(V.start.ask.subject);
    const mailLink = `<a class="vx-lnk" href="mailto:${MAIL}?subject=${subject}" data-support="true">${MAIL}</a>`;
    const waLink = (c: string) =>
      `<a class="vx-lnk" href="https://wa.me/${PHONE}?text=${encodeURIComponent(V.activate.waGreeting).replace(/'/g, "&#x27;")}" target="_blank" rel="noopener noreferrer" data-support-wa="true">${c}</a>`;
    const ON_WA = { fr: "sur WhatsApp", en: "on WhatsApp" }[l];
    const REPEAT = { fr: "Si cela se répète, écrivez-nous ", en: "If it keeps happening, write to us " }[l];
    const US = { fr: "Pour votre compte et le service, écrivez-nous ", en: "For your account and the service, write to us " }[l];
    const OR = { fr: " ou à ", en: " or at " }[l];
    const AT = { fr: "à ", en: "at " }[l];
    // The expected sentence tail per state (after the sentence's opening words).
    const tail = (st: (typeof STATES)[number]) =>
      st.email && st.phone ? `${waLink(ON_WA)}${OR}${mailLink}.` : st.phone ? `${waLink(ON_WA)}.` : st.email ? `${AT}${mailLink}.` : null;
    const genericRow = (html: string) => html.split('data-outcome="generic"')[1]?.split("</tr>")[0] ?? "";
    // The server builds the link (lib/support-contact.ts) and hands it down.
    const waUrlOf = (phone: string | null) => (phone ? supportWhatsappUrl("vox", l, { SUPPORT_WHATSAPP: phone }) : null);
    for (const st of STATES) {
      await test(`${l} ${st.name}: the test's generic failure`, () => {
        const html = genericRow(renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(HelpContent, { locale: l, supportEmail: st.email, supportUrl: waUrlOf(st.phone) }))));
        assert.ok(decode(html).includes(T), "the true sentence stays");
        const want = tail(st);
        if (want === null) {
          assert.doesNotMatch(html, WRITE, "no « écrivez-nous » without a contact");
          assert.doesNotMatch(html, /mailto:|wa\.me/);
        } else {
          assert.ok(html.includes(`${REPEAT.replace(/'/g, "&#x27;")}${want}`), `the sentence with its link(s): ${html}`);
          assert.equal(html.includes("wa.me"), st.phone !== null, "WhatsApp link only with a number");
          assert.equal(html.includes("mailto:"), st.email !== null, "mailto only with an address");
        }
      });
      await test(`${l} ${st.name}: /aide/demarrer's account clause`, () => {
        const t = voxT(l);
        const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(StartAskUs, { t, email: st.email, waUrl: waUrlOf(st.phone) })));
        const want = tail(st);
        if (want === null) assert.equal(html, "", "absent without a contact");
        else assert.ok(html.includes(`data-ask-us="true"><p class="vx:m-0">${US}${want}</p>`), `the sentence with its link(s): ${html}`);
      });
    }
    await test(`${l}: the whole help page without a contact asks nobody to write`, () => {
      assert.doesNotMatch(render(l), WRITE);
    });
    await test(`${l}: the WhatsApp greeting names Vox Tamara, never aitamara`, () => {
      assert.match(V.activate.waGreeting, /Vox Tamara/);
      assert.doesNotMatch(V.activate.waGreeting, /aitamara/i);
      assert.equal(V.activate.waGreeting, { fr: "Bonjour, j'ai une question sur Vox Tamara.", en: "Hello, I have a question about Vox Tamara." }[l]);
      assert.equal(V.activate.whatsapp, { fr: "Nous écrire sur WhatsApp", en: "Message us on WhatsApp" }[l]);
    });
  }
  // ── VP 05/12: no vox message tells the customer to activate / pay ──────
  // Online payment is not open: « Activez votre offre » orders something the
  // site can't do. Imperative forms only: FR « (Ré)activez » (not after
  // « vous », so « quand vous activez » / « activerez » / « activée » pass);
  // EN "(Re)activate" opening a sentence or after "please" ("when you
  // activate your plan" is a fact and passes). Keys and identifiers that
  // merely contain the word are not scanned (values only).
  // ALLOW-LIST: EMPTY today. The PLAN_CHECKOUT PR adds its checkout-only keys
  // here (by key path) when the payment opens.
  // CHECKOUT-ONLY NOTES (VP): the swap back to « activer » with PLAN_CHECKOUT also
  // covers these facts written for a closed payment: the add lines and the two
  // trial_limit refusals (« …fait partie de l'offre »), and a returning account's
  // billing (account.trialReused.lede « L'offre et ce qu'elle comprend. » ←
  // « L'offre que vous pouvez activer… », account.trialReused.offerTitle
  // « L'offre » ← « L'offre à activer »), and the released number (VP 07/12:
  // vox account.billing.plan.numberReleased + numberReleasedWrite and
  // reception's Email.trialDeleted.numberReleasedLine « …libéré à la fin de
  // l'essai. Écrivez-nous pour poursuivre. » ← « Un nouveau numéro vous sera
  // attribué quand vous activerez votre offre. »).
  const ACTIVATE_ALLOWED: readonly string[] = [];
  // NARROW EXEMPTION (VP 14/12, PR 4b): the AGENT's own settings switch, not a plan. « Réactivez-le dans ses
  // réglages » turns an agent back on with the switch on its page (« Agent activé »), something the site does
  // today; the billing reason above does not apply. By exact key path only, and only for a sentence that names
  // the settings (« réglages ») and no offer / plan: « Réactivez votre offre » in these keys is still RED.
  const ACTIVATE_AGENT_SWITCH: readonly string[] = ["account.agent.way.off"]; // (mic.error.connectorOff left with MicTest.tsx)
  const agentSwitchSentence = (k: string, v: string) => ACTIVATE_AGENT_SWITCH.includes(k) && /\bréglages\b/i.test(v) && !/\boffre\b|\bplan\b/i.test(v);
  const ACTIVATE_FR = /(?<!\bvous\s)\b(?:r[ée])?activez\b/i;
  const ACTIVATE_EN = /(?:^|[.!?:;]\s+|\bplease\s+)(?:re)?activate\b/i;
  const activateOrders = (v: string) => ACTIVATE_FR.test(v) || ACTIVATE_EN.test(v);
  const activateOffenders = (messages: Record<VoxLocale, unknown>) =>
    VOX_LOCALES.flatMap((l) => flat(messages[l]).filter(([k, v]) => activateOrders(v) && !ACTIVATE_ALLOWED.includes(k) && !agentSwitchSentence(k, v)).map(([k]) => `${l}:${k}`));
  await test("guard: no vox message tells the customer to activate / pay (imperative forms, both directions)", () => {
    const all = Object.fromEntries(VOX_LOCALES.map((l) => [l, VOX_MESSAGES[l].Vox])) as Record<VoxLocale, unknown>;
    assert.deepEqual(activateOffenders(all), [], "a message orders an activation / payment");
    assert.deepEqual([...ACTIVATE_ALLOWED], [], "the allow-list is empty until PLAN_CHECKOUT");
    // Both directions of the pattern.
    for (const v of ["Activez votre offre.", "Réactivez votre offre pour continuer.", "Votre compte n'est pas actif : réactivez votre offre.", "Votre essai est fini. Activez votre offre pour en ajouter.", "Activate your plan to add more.", "Your account is not active: reactivate your plan.", "Trial over. Reactivate it.", "Please activate your plan."]) {
      assert.ok(activateOrders(v), `caught: ${v}`);
    }
    for (const v of ["Activé", "Désactivé", "Offre active", "Active jusqu'au", "Un nouveau numéro vous sera attribué quand vous activerez votre offre.", "une fois votre offre activée", "si vous activez votre offre", "Plan active", "Active until", "A new number will be assigned when you activate your plan.", "Your first agent can't be deleted while your plan is active.", "Your account has no active plan: a number comes with the plan."]) {
      assert.ok(!activateOrders(v), `a fact passes: ${v}`);
    }
    // Mutant: « Activez votre offre » re-added → the guard fails and names the key.
    const fr = JSON.parse(JSON.stringify(VOX_MESSAGES.fr.Vox)) as { account: { agents: { trial: string } } };
    fr.account.agents.trial = "{max, plural, one {# agent} other {# agents}} pendant l'essai. Activez votre offre pour en ajouter.";
    assert.deepEqual(activateOffenders({ ...all, fr }), ["fr:account.agents.trial"], "the mutant is named by its key");
    const keyAt = (o: unknown, key: string) => key.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown>)[k], o) as string;
    // The agent-switch exemption: the shipped sentences pass (presence: the sensor still reads them as orders) ...
    for (const k of ACTIVATE_AGENT_SWITCH) assert.ok(activateOrders(keyAt(VOX_MESSAGES.fr.Vox, k)), `fr:${k} is an order the exemption covers`);
    // ... and a PLAN sentence planted in an exempted key is still RED (with or without « réglages »).
    for (const planted of ["Réactivez votre offre.", "Réactivez votre offre dans vos réglages."]) {
      const m = JSON.parse(JSON.stringify(VOX_MESSAGES.fr.Vox)) as { account: { agent: { way: { off: string } } } };
      m.account.agent.way.off = planted;
      assert.deepEqual(activateOffenders({ ...all, fr: m }), ["fr:account.agent.way.off"], `planted « ${planted} » in an exempted key is RED`);
    }
    // ... and the agent sentence in a key that is NOT exempted is RED (exact key path).
    const moved = JSON.parse(JSON.stringify(VOX_MESSAGES.fr.Vox)) as { account: { agents: { trial: string } } };
    moved.account.agents.trial = keyAt(VOX_MESSAGES.fr.Vox, "account.agent.way.off");
    assert.deepEqual(activateOffenders({ ...all, fr: moved }), ["fr:account.agents.trial"], "the exemption is by key path");
  });
  // The rule, pure over the flattened messages so a mutant can prove it.
  const VARIANT_KEYS = VOX_WRITE_TO_US_KEYS.flatMap((k) => VOX_WRITE_TO_US_VARIANTS.map((v) => ({ key: `${k}${v.suffix}`, mail: v.mail, wa: v.wa })));
  const writeOffenders = (flatL: Record<string, string>, pending: readonly string[] = []): string[] => {
    const out: string[] = [];
    const allowed = new Set<string>([...VARIANT_KEYS.map((v) => v.key), "activate.write", "account.billing.plan.numberReleasedWrite", "account.agent.numberChoice.contact", ...pending]);
    for (const [k, v] of Object.entries(flatL)) if (WRITE.test(v) && !allowed.has(k)) out.push(`${k}: « écrivez-nous » without a link`);
    for (const v of VARIANT_KEYS) {
      const msg = flatL[v.key];
      if (msg === undefined) {
        out.push(`${v.key}: missing`);
        continue;
      }
      if (/<mail>\{email\}<\/mail>/.test(msg) !== v.mail) out.push(`${v.key}: ${v.mail ? "lacks" : "must not carry"} <mail>{email}</mail>`);
      if (/<wa>[^<]+<\/wa>/.test(msg) !== v.wa) out.push(`${v.key}: ${v.wa ? "lacks" : "must not carry"} the <wa> link`);
    }
    return out;
  };
  await test("general guard: every « écrivez-nous » message carries a link (WhatsApp or the address)", () => {
    // Keys allowed to say it: the contact-carrying variants (rendered by
    // voxSupportSentence: <key> = the address, <key>Wa = WhatsApp, <key>Both =
    // both; null while neither is set), and activate.write, the LINK text of
    // ActivationLine (rendered only inside its mailto), and
    // account.billing.plan.numberReleasedWrite, the LINK text of
    // NumberReleasedNotice (VP 07/12, only inside its WhatsApp link), and
    // account.agent.numberChoice.contact, the LINK text of NumberChoice (only
    // inside its support link: vox-number-choice.test.ts).
    // PENDING: lines that still say it without a link. EMPTY; it may only
    // shrink, never grow.
    const PENDING: string[] = [];
    for (const l of VOX_LOCALES) {
      const flatL = Object.fromEntries(flat(VOX_MESSAGES[l].Vox));
      assert.deepEqual(writeOffenders(flatL, PENDING), [], `${l}: a « écrivez-nous » line must carry a link`);
      // Mutants: a bare « écrivez-nous », a WhatsApp variant without its link, an address variant without the address.
      assert.deepEqual(writeOffenders({ ...flatL, "pages.x": "Écrivez-nous." }), ["pages.x: « écrivez-nous » without a link"]);
      assert.equal(writeOffenders({ ...flatL, "start.ask.usWa": "Écrivez-nous sur WhatsApp." }).length, 1, "a WhatsApp variant without <wa> is caught");
      assert.equal(writeOffenders({ ...flatL, "start.ask.usBoth": "Écrivez-nous <wa>sur WhatsApp</wa>." }).length, 1, "a both variant without the address is caught");
    }
    // Each such key is read only through voxSupportSentence; activate.write only inside ActivationLine's mailto.
    const sources = [
      "app/vox-site/[locale]/aide/HelpContent.tsx",
      "app/vox-site/[locale]/aide/demarrer/page.tsx",
      "components/vox/SupportSentence.tsx",
      "components/vox/ActivationLine.tsx",
      "components/vox/AgentWizard.tsx",
      "components/vox/ClaimNotice.tsx",
      "components/vox/sections.tsx",
    ].map((f) => [f, read(f)] as const);
    for (const [f, src] of sources) {
      for (const { key } of VARIANT_KEYS) {
        const direct = new RegExp(`\\bt(?:\\.rich)?\\(\\s*"${key.replace(/\./g, "\\.")}"`);
        assert.doesNotMatch(src, direct, `${f}: ${key} is never read bare`);
      }
      if (f !== "components/vox/ActivationLine.tsx") assert.doesNotMatch(src, /"activate\.write"/, `${f}: activate.write only in ActivationLine`);
    }
    assert.match(read("components/vox/ActivationLine.tsx"), /<a className="vx-lnk" href=\{mailHref\} data-support>\s*\{waLink \? t\("activate\.email"\) : t\("activate\.write"\)\}/, "activate.write is the mailto's own text");
    assert.match(read("components/vox/SupportSentence.tsx"), /if \(!mailHref && !waHref\) return null;/);
    const released = read("components/vox/NumberReleasedNotice.tsx");
    assert.match(released, /\{waUrl \? \(\s*<>\s*\{" "\}\s*<a className="vx-lnk" href=\{waUrl\} target="_blank" rel="noopener noreferrer" data-support-wa>\s*\{t\("account\.billing\.plan\.numberReleasedWrite"\)\}/, "numberReleasedWrite is the WhatsApp link's own text, only with a contact");
    assert.equal(released.match(/"account\.billing\.plan\.numberReleasedWrite"/g)?.length, 1, "numberReleasedWrite read once");
    for (const [f, src] of sources) assert.doesNotMatch(src, /numberReleasedWrite/, `${f}: numberReleasedWrite only in NumberReleasedNotice`);
  });

  if (failed) {
    console.error(`vox-help: ${failed} failed`);
    process.exit(1);
  }
  console.log("vox-help: all assertions passed");
}

void main();
