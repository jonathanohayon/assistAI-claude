// V3: the contract facts the vox help page (/<locale>/aide) shows, read from
// the code. The values /fonctionnement also shows (hold delay, header, call id
// format, history cap, request fields) have ONE owner, V2's
// components/vox/contract-facts.ts, which pins them to the worker; this module
// adds only what the developer reference needs on top (User-Agent, size limit,
// ports, the test's shape and rate limit) and the code samples.
// SERVER-ONLY by import (lib/tools/client-agent-test.ts uses node:crypto).
import { CALLER_HEBREW_LANGUAGE, VOX_CONTRACT, VOX_HOLD_LINES, VOX_HOLD_MODES, VOX_HOLD_MS } from "@/components/vox/contract-facts";
import type { VoxLocale } from "@/components/vox/locales";
import { AGENT_REACH_LIMIT } from "@/lib/connectors/agent-reach-policy";
import { ALLOWED_PORTS } from "@/lib/net/safe-url";
import { EXAMPLE_AGENT_URL, exampleRequestBody, exampleRequestText, type ExampleWords } from "@/lib/tools/client-agent-help";
import { CLIENT_AGENT_BUDGET_MS } from "@/lib/tools/client-agent-budgets";
import {
  CLIENT_AGENT_TEST_MAX_BYTES,
  CLIENT_AGENT_TEST_QUESTIONS,
  CLIENT_AGENT_USER_AGENT,
  clientAgentTestBody,
  signBody,
} from "@/lib/tools/client-agent-test";
import { CLIENT_AGENT_MODES } from "@/lib/tools/contract";

/** The response field the test route and the worker read (pinned against hasAnswer). */
export const RESPONSE_FIELD = "answer";

/**
 * The previous contract's response field, still read when RESPONSE_FIELD is
 * not a string: lib/tools/client-agent-test.ts hasAnswer (pinned by the test)
 * and the worker's src/client-agent.ts:143 (f347e59).
 */
export const LEGACY_RESPONSE_FIELD = "reply";

/** Owned by components/vox/contract-facts.ts (M7: one source with the `language` field's words). */
export { CALLER_HEBREW_LANGUAGE };

/** The statuses that count as an answer (pinned against runClientAgentTest: 200..299). */
export const OK_STATUS_CLASS = "2xx";

/**
 * turn_id of a test request, and of the greeting request in voice-only mode
 * (worker src/brain-mode.ts:339 builds the greeting with turnId: 0).
 */
export const GREETING_TURN_ID = (JSON.parse(clientAgentTestBody("fr")) as { turn_id: number }).turn_id;

/**
 * The "Tester" route's rate limit (app/api/dashboard/connectors/[id]/test/
 * route.ts): read from the constant that route consumes, never typed here.
 */
export const TEST_RATE_LIMIT: { count: number; minutes: number } = { count: AGENT_REACH_LIMIT.perAccount, minutes: AGENT_REACH_LIMIT.windowMs / 60_000 };

/**
 * The request's HTTP method: the first word of the help's own request sample
 * (lib/tools/client-agent-help.ts exampleRequestText, built from the same
 * constants as the request Tamara sends). Read by the agent forms' notes
 * (../compte/agent-tips.ts) and the OpenAPI document (./openapi.ts).
 */
export const REQUEST_METHOD = exampleRequestText("fr", { question: "", callerSaid: "", prevUser: "", prevAgent: "", answer: "" }).split(" ", 1)[0];

/** Mock secret of the examples: obviously fake, unprefixed (it must not look like a real format). */
export const EXAMPLE_SECRET = "mock-secret-5f1d0c";

/** The Node sample's runtime (node:http + node:crypto only). */
export const SAMPLE_RUNTIME = "Node 18+";
/** The Python sample's runtime (hmac + hashlib only). */
export const PYTHON_RUNTIME = "Python 3";

export const voxHelpFacts = {
  header: VOX_CONTRACT.header,
  userAgent: CLIENT_AGENT_USER_AGENT,
  fields: VOX_CONTRACT.fields,
  responseField: RESPONSE_FIELD,
  legacyResponseField: LEGACY_RESPONSE_FIELD,
  hebrewLanguage: CALLER_HEBREW_LANGUAGE,
  okStatus: OK_STATUS_CLASS,
  greetingTurn: GREETING_TURN_ID,
  modes: CLIENT_AGENT_MODES,
  languages: Object.keys(CLIENT_AGENT_TEST_QUESTIONS) as readonly string[],
  callIdLength: VOX_CONTRACT.callIdHex,
  historyTurns: VOX_CONTRACT.historyTurns,
  holdMs: VOX_HOLD_MS,
  holdModes: VOX_HOLD_MODES as readonly string[],
  holdLines: VOX_HOLD_LINES as Readonly<Record<string, string>>,
  // Per mode, the ONE web copy (lib/tools/client-agent-budgets.ts, pinned to
  // the worker): the connector test uses the agent's mode's budget (#528).
  voiceBudgetMs: CLIENT_AGENT_BUDGET_MS.voice,
  leadBudgetMs: CLIENT_AGENT_BUDGET_MS.lead,
  maxKb: CLIENT_AGENT_TEST_MAX_BYTES / 1024,
  ports: ALLOWED_PORTS,
  testQuestions: CLIENT_AGENT_TEST_QUESTIONS,
  testRate: TEST_RATE_LIMIT,
  exampleUrl: EXAMPLE_AGENT_URL,
};
export type VoxHelpFacts = typeof voxHelpFacts;

/** "2,5 s" / "2.5 s" (no-break space, as V2's copy): a limit in seconds, in the page's locale. */
export function formatSeconds(locale: VoxLocale, ms: number): string {
  return `${new Intl.NumberFormat(locale === "en" ? "en-US" : "fr-FR", { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
}

/**
 * The environment variable the sample servers read the signing secret from
 * (both samples and the start page's steps read THIS constant).
 */
export const SAMPLE_SECRET_ENV = "AGENT_SECRET";

/**
 * The sample servers' words. `provisional`: the first-launch sentence (the
 * secret exists only once the agent is created); `marker`: the end-of-line
 * comment on the ONE line to replace (the start page says « la ligne
 * marquée »). Both optional: the help's older tests build the server without them.
 */
export type VoxServerWords = { answer: string; secretComment: string; logicComment: string; runComment: string; provisionalComment?: string; marker?: string };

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
export function voxServerText(w: VoxServerWords, locale: VoxLocale, f: VoxHelpFacts = voxHelpFacts): string {
  return `// server.mjs (${SAMPLE_RUNTIME}, no dependency)
// ${w.runComment}: ${SAMPLE_SECRET_ENV}=${EXAMPLE_SECRET} node server.mjs
import { createServer } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";

// ${w.secretComment}${w.provisionalComment ? `\n// ${w.provisionalComment}` : ""}
const SECRET = process.env.${SAMPLE_SECRET_ENV};
if (!SECRET) {
  console.error("${SAMPLE_SECRET_ENV} is required");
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
    // ${w.logicComment}
    const ${f.responseField} = ${JSON.stringify(w.answer)};${w.marker ? ` // ${w.marker}` : ""}
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ${f.responseField} }));
  });
}).listen(Number(process.env.PORT ?? 3000));`;
}

/** The same server in Python 3 (standard library only): checks the signature, answers. */
export function voxServerPythonText(w: VoxServerWords, f: VoxHelpFacts = voxHelpFacts): string {
  return `# server.py (${PYTHON_RUNTIME}, standard library only)
# ${w.runComment}: ${SAMPLE_SECRET_ENV}=${EXAMPLE_SECRET} python3 server.py
import hashlib
import hmac
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

# ${w.secretComment}${w.provisionalComment ? `\n# ${w.provisionalComment}` : ""}
SECRET = os.environ.get("${SAMPLE_SECRET_ENV}")
if not SECRET:
    print("${SAMPLE_SECRET_ENV} is required", file=sys.stderr)
    sys.exit(1)


class Agent(BaseHTTPRequestHandler):
    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))  # the raw bytes, before json.loads
        expected = hmac.new(SECRET.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        got = self.headers.get("${f.header}") or ""
        if not hmac.compare_digest(expected.encode("ascii"), got.encode("utf-8")):
            self.send_response(401)
            self.end_headers()
            return
        question = json.loads(raw.decode("utf-8"))["question"]
        # ${w.logicComment}
        ${f.responseField} = ${JSON.stringify(w.answer)}${w.marker ? `  # ${w.marker}` : ""}
        body = json.dumps({"${f.responseField}": ${f.responseField}}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


HTTPServer(("", int(os.environ.get("PORT", "3000"))), Agent).serve_forever()`;
}

export type VoxVerifyWords = { runComment: string; fnComment: string; headerComment: string; workedComment: string };

/** The worked example's three values (mock secret, the body as sent, its signature). */
function worked(language: string, w: ExampleWords) {
  const raw = voxRawBody(language, w);
  return { raw, signature: signBody(raw, EXAMPLE_SECRET) };
}

/**
 * V10: a runnable Node check of the worked example: the verify function a
 * server uses, then the worked values. Exits 0 and prints "ok" when the
 * signature matches, 1 and "mismatch" otherwise (the test runs it).
 */
export function voxVerifyNodeText(language: string, w: ExampleWords, v: VoxVerifyWords, f: VoxHelpFacts = voxHelpFacts): string {
  const { raw, signature } = worked(language, w);
  return `// verify.mjs (${SAMPLE_RUNTIME}, no dependency)
// ${v.runComment}: node verify.mjs
import { createHmac, timingSafeEqual } from "node:crypto";

// ${v.fnComment}
// ${v.headerComment}: req.headers["${f.header.toLowerCase()}"]
export function verifySignature(rawBody, received, secret) {
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
  const got = Buffer.from(String(received ?? ""));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

// ${v.workedComment}
const secret = ${JSON.stringify(EXAMPLE_SECRET)};
const rawBody = Buffer.from(${JSON.stringify(raw)}, "utf8");
const received = ${JSON.stringify(signature)};

const ok = verifySignature(rawBody, received, secret);
console.log(ok ? "ok" : "mismatch");
process.exit(ok ? 0 : 1);`;
}

/** V10: the same check in Python 3 (standard library only), same output and exit codes. */
export function voxVerifyPythonText(language: string, w: ExampleWords, v: VoxVerifyWords, f: VoxHelpFacts = voxHelpFacts): string {
  const { raw, signature } = worked(language, w);
  // A JSON string literal is a valid Python 3 string literal (same escapes, UTF-8 source).
  return `# verify.py (${PYTHON_RUNTIME}, standard library only)
# ${v.runComment}: python3 verify.py
import hashlib
import hmac
import sys


# ${v.fnComment}
# ${v.headerComment}: request.headers["${f.header}"]
def verify_signature(raw_body: bytes, received: str, secret: str) -> bool:
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode("ascii"), (received or "").encode("utf-8"))


# ${v.workedComment}
secret = ${JSON.stringify(EXAMPLE_SECRET)}
raw_body = ${JSON.stringify(raw)}.encode("utf-8")
received = ${JSON.stringify(signature)}

ok = verify_signature(raw_body, received, secret)
print("ok" if ok else "mismatch")
sys.exit(0 if ok else 1)`;
}
