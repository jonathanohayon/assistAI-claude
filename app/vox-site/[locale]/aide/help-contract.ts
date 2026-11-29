// V3: the contract facts the vox help page (/<locale>/aide) shows, read from
// the modules the web test route and the worker share. Nothing is typed twice:
// the page renders these values, and scripts/tests/vox-help.test.ts pins each
// one against its source (or, for the worker-only values, against the
// worker's file:line, as lib/tools/client-agent-help.ts already does).
// SERVER-ONLY by import (lib/tools/client-agent-test.ts uses node:crypto):
// the help page is a server component; no client part receives these modules.
import { CLIENT_AGENT_REQUEST_FIELDS, EXAMPLE_AGENT_URL, WORKER_VOICE_BUDGET_MS, exampleRequestBody, type ExampleWords } from "@/lib/tools/client-agent-help";
import {
  CLIENT_AGENT_TEST_BUDGET_MS,
  CLIENT_AGENT_TEST_MAX_BYTES,
  CLIENT_AGENT_TEST_QUESTIONS,
  CLIENT_AGENT_USER_AGENT,
  signBody,
} from "@/lib/tools/client-agent-test";
import { CLIENT_AGENT_MODES } from "@/lib/tools/contract";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";
import { VOX_CONTRACT, VOX_HOLD_MS } from "@/components/vox/contract-facts";
import type { VoxLocale } from "@/components/vox/locales";

// The hold delay, the header and the call id format have ONE owner:
// components/vox/contract-facts.ts (V2), which pins them to the worker.

/** The response field the test route and the worker read (hasAnswer, askClientAgent). */
export const RESPONSE_FIELD = "answer";

/**
 * The "Tester" route's rate limit (app/api/dashboard/connectors/[id]/test/
 * route.ts:19, an inline createRateLimiter, not exported): pinned by the test
 * against that line.
 */
export const TEST_RATE_LIMIT = { count: 5, minutes: 10 };

/** Mock secret of the examples: obviously fake, unprefixed (it must not look like a real format). */
export const EXAMPLE_SECRET = "mock-secret-5f1d0c";

export const voxHelpFacts = {
  header: VOX_CONTRACT.header,
  userAgent: CLIENT_AGENT_USER_AGENT,
  fields: CLIENT_AGENT_REQUEST_FIELDS,
  responseField: RESPONSE_FIELD,
  modes: CLIENT_AGENT_MODES,
  languages: Object.keys(CLIENT_AGENT_TEST_QUESTIONS) as readonly string[],
  callIdLength: VOX_CONTRACT.callIdHex,
  historyTurns: VOX_CONTRACT.historyTurns,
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
