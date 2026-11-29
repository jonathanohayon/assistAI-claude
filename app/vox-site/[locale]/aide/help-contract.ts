// V3: the contract facts the vox help page (/<locale>/aide) shows, read from
// the modules the web test route and the worker share. Nothing is typed twice:
// the page renders these values, and scripts/tests/vox-help.test.ts pins each
// one against its source (or, for the worker-only values, against the
// worker's file:line, as lib/tools/client-agent-help.ts already does).
// SERVER-ONLY by import (lib/tools/client-agent-test.ts uses node:crypto):
// the help page is a server component; no client part receives these modules.
import { CLIENT_AGENT_REQUEST_FIELDS, EXAMPLE_AGENT_URL, EXAMPLE_CALL_ID, WORKER_HISTORY_TURNS, WORKER_VOICE_BUDGET_MS, exampleRequestBody, type ExampleWords } from "@/lib/tools/client-agent-help";
import {
  CLIENT_AGENT_SIGNATURE_HEADER,
  CLIENT_AGENT_TEST_BUDGET_MS,
  CLIENT_AGENT_TEST_MAX_BYTES,
  CLIENT_AGENT_TEST_QUESTIONS,
  CLIENT_AGENT_USER_AGENT,
  signBody,
} from "@/lib/tools/client-agent-test";
import { CLIENT_AGENT_MODES } from "@/lib/tools/contract";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";
import type { VoxLocale } from "@/components/vox/locales";

/**
 * The holding line's delay. Worker only (not importable from web), pinned by
 * the test with its source:
 *   src/stall-gate.ts:9   STALL_AFTER_MS = 1500
 *   src/client-agent.ts:31 CLIENT_AGENT_STALL_MS = STALL_AFTER_MS
 *   used by both roles: lead (tool call) and voice (src/brain-mode.ts:261).
 * NOTE: lib/tools/client-agent-help.ts WORKER_STALL_MS still says 700 (the
 * worker before stall-gate); today's help page is out of V3's scope.
 */
export const VOX_HOLD_MS = 1500;

/** The response field the test route and the worker read (hasAnswer, askClientAgent). */
export const RESPONSE_FIELD = "answer";

/**
 * The "Tester" route's rate limit (app/api/dashboard/connectors/[id]/test/
 * route.ts:19, an inline createRateLimiter, not exported): pinned by the test
 * against that line.
 */
export const TEST_RATE_LIMIT = { count: 5, minutes: 10 };

/** Mock secret of the signature example. Real secrets are random, with no prefix. */
export const EXAMPLE_SECRET = "whsec_mock_5f1d0c";

export const voxHelpFacts = {
  header: CLIENT_AGENT_SIGNATURE_HEADER,
  userAgent: CLIENT_AGENT_USER_AGENT,
  fields: CLIENT_AGENT_REQUEST_FIELDS,
  responseField: RESPONSE_FIELD,
  modes: CLIENT_AGENT_MODES,
  languages: Object.keys(CLIENT_AGENT_TEST_QUESTIONS) as readonly string[],
  callIdLength: EXAMPLE_CALL_ID.length,
  historyTurns: WORKER_HISTORY_TURNS,
  holdMs: VOX_HOLD_MS,
  voiceBudgetMs: WORKER_VOICE_BUDGET_MS,
  leadBudgetMs: CLIENT_AGENT_TEST_BUDGET_MS,
  maxKb: CLIENT_AGENT_TEST_MAX_BYTES / 1024,
  ports: ALLOWED_PORTS,
  testQuestions: CLIENT_AGENT_TEST_QUESTIONS,
  testRate: TEST_RATE_LIMIT,
};
export type VoxHelpFacts = typeof voxHelpFacts;

/** "2,5 s" / "2.5 s" (no-break space, as the home's copy): a limit in seconds, in the page's locale. */
export function formatSeconds(locale: VoxLocale, ms: number): string {
  return `${new Intl.NumberFormat(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}

export type VoxExampleWords = ExampleWords & { secretComment: string; logicComment: string; runComment: string };

/** The request as sent: headers, then the body pretty-printed for reading. */
export function voxRequestText(language: string, w: ExampleWords, f: VoxHelpFacts = voxHelpFacts): string {
  return [
    `POST ${EXAMPLE_AGENT_URL}`,
    "Content-Type: application/json",
    `User-Agent: ${f.userAgent}`,
    `${f.header}: <HMAC-SHA256 hex>`,
    "",
    JSON.stringify(exampleRequestBody(language, w), null, 2),
  ].join("\n");
}

export function voxResponseText(w: ExampleWords, f: VoxHelpFacts = voxHelpFacts): string {
  return ["HTTP/1.1 200 OK", "Content-Type: application/json", "", JSON.stringify({ [f.responseField]: w.answer })].join("\n");
}

/** The compact body as it travels (the bytes that are signed). */
export function voxRawBody(language: string, w: ExampleWords): string {
  return JSON.stringify(exampleRequestBody(language, w));
}

/** A worked signature: mock secret, the raw body, the hex HMAC computed here. */
export function voxSignatureText(language: string, w: ExampleWords, f: VoxHelpFacts = voxHelpFacts): string {
  const raw = voxRawBody(language, w);
  return [`secret = ${EXAMPLE_SECRET}`, `body   = ${raw}`, "", `${f.header}: ${signBody(raw, EXAMPLE_SECRET)}`].join("\n");
}

/** A minimal Node server (no dependency): checks the signature, answers. */
export function voxServerText(w: VoxExampleWords, locale: VoxLocale, f: VoxHelpFacts = voxHelpFacts): string {
  return `// server.mjs (Node 18+, no dependency)
// ${w.runComment}: AGENT_SECRET=${EXAMPLE_SECRET} node server.mjs
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

// ${w.secretComment}
const SECRET = process.env.AGENT_SECRET;
if (!SECRET) {
  console.error("AGENT_SECRET is required");
  process.exit(1);
}

createServer((req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks); // the raw bytes, before JSON.parse
    const expected = createHmac("sha256", SECRET).update(raw).digest("hex");
    const got = String(req.headers["${f.header.toLowerCase()}"] ?? "");
    if (got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
      return res.writeHead(401).end();
    }
    const { question } = JSON.parse(raw.toString("utf8"));
    // ${w.logicComment} (< ${formatSeconds(locale, f.leadBudgetMs)})
    const ${f.responseField} = ${JSON.stringify(w.answer)};
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ${f.responseField} }));
  });
}).listen(Number(process.env.PORT ?? 3000));`;
}
