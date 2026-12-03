// The help page "How to get your agent's address" (/dashboard/agent/help):
// the contract facts and the copyable example, built from the SAME constants
// as the request Tamara sends (lib/tools/client-agent-test.ts, which mirrors
// the worker's src/client-agent.ts). Nothing here is typed twice: the page
// and its test read these values, so a contract change shows on the page.
// SERVER-ONLY by import (client-agent-test.ts uses node:crypto): the page
// content is a server component; client parts receive plain strings.

import { CLIENT_AGENT_BUDGET_MS } from "@/lib/tools/client-agent-budgets";
import {
  CLIENT_AGENT_SIGNATURE_HEADER,
  CLIENT_AGENT_TEST_MAX_BYTES,
  CLIENT_AGENT_USER_AGENT,
  clientAgentTestBody,
} from "@/lib/tools/client-agent-test";

/** The request body's fields, in the order Tamara sends them. */
export const CLIENT_AGENT_REQUEST_FIELDS = Object.keys(JSON.parse(clientAgentTestBody("fr")) as Record<string, unknown>) as readonly string[];

/** Placeholder address of every example (never a real host). */
export const EXAMPLE_AGENT_URL = "https://agent.example.test/ask";
/** Mock call id, in the real format (16 lowercase hex characters). */
export const EXAMPLE_CALL_ID = "3f9a1c2e7b4d8a60";

/**
 * The worker's own values for a CALL (repo assistAI-claude-agent, read at
 * main f347e59, checked 2026-12-04). The worker isn't importable from web:
 * these are copies, pinned by scripts/tests/agent-help-page.test.ts with the
 * same file:line.
 *   voice budget    src/brain-mode.ts:44 CLIENT_AGENT_VOICE_BUDGET_MS = TURN_BUDGET_MS
 *                   (src/agent-webhook.ts:29 = 2000), used at :276 and :340
 *   history cap     src/client-agent.ts:33 CLIENT_AGENT_HISTORY_TURNS = 6 (slice at :75)
 *   holding line    src/stall-gate.ts:9 STALL_AFTER_MS = 1500, re-exported as
 *                   src/client-agent.ts:31 CLIENT_AGENT_STALL_MS
 *                   (lead: tools/client-agent.ts:82; voice: src/brain-mode.ts:261);
 *                   in "lead" it is skipped with no TTS engine (agent.ts:1758)
 *   lead budget     src/client-agent.ts:25 CLIENT_AGENT_BUDGET_MS = 2500 (= the web test's)
 *   size limit      src/net/agent-post.ts:25 MAX_RESPONSE_BYTES = 64 KB (= the web test's)
 *   retry           src/net/agent-post.ts:12-17 / :72: one retry on a fresh
 *                   connection (a stale keep-alive socket), same deadline
 *   lead no answer  src/client-agent.ts:178: the MODEL is told to say it notes
 *                   the request for the team, never to offer a message (no
 *                   owner channel); the words are the model's, not fixed
 */
/** The voice budget: the ONE web copy, lib/tools/client-agent-budgets.ts (same worker pin as above). */
export const WORKER_VOICE_BUDGET_MS = CLIENT_AGENT_BUDGET_MS.voice;
export const WORKER_HISTORY_TURNS = 6;
/** Mirrors the worker's src/stall-gate.ts:9 STALL_AFTER_MS = 1500 (main f347e59, checked 2026-12-04). */
export const WORKER_STALL_MS = 1500;
/**
 * The holding line's TEXT, per call language: worker src/agent-webhook.ts:44-46
 * STALL (spoken by stallLine at src/brain-mode.ts:260, "lead" and "voice"
 * alike; any other language falls back to "en"), read at worker main
 * f347e59, checked 2026-12-04. Fixed: not a setting.
 */
export const WORKER_HOLD_LINES = {
  fr: "Un instant, je vérifie.",
  en: "One moment, let me check.",
  he: "רגע אחד, אני בודקת.",
} as const;

/**
 * What Tamara says in "voice" mode when the customer's agent gave no usable
 * answer, per call language: worker src/brain-mode.ts:165-168 APOLOGY (apologyLine
 * at :171; any other language falls back to "en"), read at worker main
 * f347e59, checked 2026-12-04. Fixed: not a setting.
 */
export const WORKER_APOLOGY_LINES = {
  fr: "Désolée, je n'arrive pas à vérifier pour le moment. Pouvez-vous répéter ?",
  en: "Sorry, I can't check that right now. Could you say it again?",
  he: "סליחה, אני לא מצליחה לבדוק כרגע. אפשר לחזור על זה?",
} as const;

export const helpFacts = {
  header: CLIENT_AGENT_SIGNATURE_HEADER,
  userAgent: CLIENT_AGENT_USER_AGENT,
  /** "2.5": the lead budget in seconds, formatted by the page per locale. */
  budgetSeconds: CLIENT_AGENT_BUDGET_MS.lead / 1000,
  /** "2": voice mode's own budget. */
  voiceBudgetSeconds: WORKER_VOICE_BUDGET_MS / 1000,
  stallSeconds: WORKER_STALL_MS / 1000,
  historyTurns: WORKER_HISTORY_TURNS,
  maxKb: CLIENT_AGENT_TEST_MAX_BYTES / 1024,
};

export type ExampleWords = { question: string; callerSaid: string; prevUser: string; prevAgent: string; answer: string };

/** The example request body: exactly the contract's fields, mock values. */
export function exampleRequestBody(language: string, w: ExampleWords): Record<string, unknown> {
  const values: Record<string, unknown> = {
    call_id: EXAMPLE_CALL_ID,
    turn_id: 2,
    language,
    question: w.question,
    caller_said: w.callerSaid,
    history: [
      { role: "user", text: w.prevUser },
      { role: "agent", text: w.prevAgent },
    ],
  };
  // Same keys, same order as the real request (a new field fails the test).
  return Object.fromEntries(CLIENT_AGENT_REQUEST_FIELDS.map((k) => [k, values[k]]));
}

export function exampleRequestText(language: string, w: ExampleWords): string {
  return [
    `POST ${EXAMPLE_AGENT_URL}`,
    "Content-Type: application/json",
    `User-Agent: ${CLIENT_AGENT_USER_AGENT}`,
    `${CLIENT_AGENT_SIGNATURE_HEADER}: <HMAC-SHA256 hex>`,
    "",
    JSON.stringify(exampleRequestBody(language, w), null, 2),
  ].join("\n");
}

export function exampleResponseText(w: ExampleWords): string {
  return ["HTTP/1.1 200 OK", "Content-Type: application/json", "", JSON.stringify({ answer: w.answer }, null, 2)].join("\n");
}

/** A minimal Node server (no dependency): checks the signature, answers. */
export function exampleServerText(w: ExampleWords): string {
  const header = CLIENT_AGENT_SIGNATURE_HEADER.toLowerCase();
  return `// server.mjs: node server.mjs (Node 18+, no dependency)
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

// The signing secret from the "Your AI agent" card: every request is signed.
const SECRET = process.env.AGENT_SECRET;
if (!SECRET) {
  console.error('AGENT_SECRET is required: copy it from the "Your AI agent" card');
  process.exit(1);
}

createServer((req, res) => {
  if (req.method !== "POST") return res.writeHead(405).end();
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks); // sign the raw bytes, as received
    const expected = createHmac("sha256", SECRET).update(raw).digest("hex");
    const got = String(req.headers["${header}"] ?? "");
    if (got.length !== expected.length || !timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
      return res.writeHead(401).end();
    }
    const { question } = JSON.parse(raw.toString("utf8"));
    // Your agent's logic goes here: answer \`question\` in under ${helpFacts.budgetSeconds} s.
    const answer = ${JSON.stringify(w.answer)};
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ answer }));
  });
}).listen(Number(process.env.PORT ?? 3000));
`;
}
