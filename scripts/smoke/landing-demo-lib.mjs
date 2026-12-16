// Pure helpers for scripts/smoke/landing-demo.mjs (the post-deploy smoke of
// the landing voice demo). No network here except runSmoke's injected fetch;
// scripts/tests/smoke-landing-demo.test.ts covers them against a local mock.

/** The marker the demo button carries in the served HTML (components/VoiceAgent.tsx). */
export const DEMO_BUTTON_MARKER = "data-voice-demo-button";
/** The session probe: POST /api/session?dry=1 (lib/session-dry-run.ts), never a mint. */
export const DRY_RUN_PATH = "/api/session?dry=1";
export const DEFAULT_TIMEOUT_MS = 15_000;

const SECRET_KEY = /secret|token|key|value|password|authorization|bearer/i;
// Key-shaped strings: provider ephemeral keys (ek_…), API keys (sk-…), JWTs,
// long opaque tokens (no hyphen: a long model id such as
// gpt-4o-realtime-preview-2024-12-17 stays readable).
const SECRET_STRING = /\b(?:ek_|sk-|sess_|eyJ)[A-Za-z0-9._-]{6,}|[A-Za-z0-9_]{32,}/g;

/** A copy of `value` with every key-like field and key-shaped string replaced. */
export function redact(value) {
  if (typeof value === "string") return value.replace(SECRET_STRING, "[redacted]");
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? "[redacted]" : redact(v);
    }
    return out;
  }
  return value;
}

/** One printable line. The reason is always passed through redact. */
export function resultLine(check, ok, detail) {
  const text = redact(String(detail ?? "")).replace(/\s+/g, " ").trim();
  return `${ok ? "ok" : "fail"} ${check}${text ? ` ${text}` : ""}`;
}

/** Landing check: status 200 and the demo button marker in the HTML. null = pass. */
export function checkLanding(status, html) {
  if (status !== 200) return `GET / answered ${status}`;
  if (!html.includes(DEMO_BUTTON_MARKER)) return `demo button marker ${DEMO_BUTTON_MARKER} not in the served HTML`;
  return null;
}

/**
 * The shape of a model id the real path can put in its WebRTC URL
 * (`?model=<id>`): a provider id such as gpt-realtime-2 or
 * gpt-4o-realtime-preview-2024-12-17. No space, no query or URL characters.
 */
export const MODEL_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

/**
 * Session check on the dry answer: 200 and exactly { ok: true, model } with a
 * model of the real path's shape. null = pass. A failure never quotes the
 * body; only a model that passed the shape check is ever printed.
 */
export function checkSession(status, body) {
  if (status !== 200) return `POST ${DRY_RUN_PATH} answered ${status}`;
  if (!body || typeof body !== "object" || Array.isArray(body)) return "answer is not a JSON object";
  if ("value" in body || "client_secret" in body) {
    return "answer carries a client secret: not the dry path (a deploy without ?dry=1 minted a key)";
  }
  const keys = Object.keys(body).sort().join(",");
  if (keys !== "model,ok") return `answer keys are not exactly ok,model (${Object.keys(body).length} keys)`;
  if (body.ok !== true) return "answer ok is not true";
  if (typeof body.model !== "string" || body.model === "") return "answer model is empty";
  if (!MODEL_SHAPE.test(body.model)) return "answer model is not a model id";
  return null;
}

/** Reads the command line. Throws a usage message on a missing argument. */
export function parseArgs(argv) {
  const args = { base: null, timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--timeout-ms") args.timeoutMs = Number(argv[++i]);
    else if (!a.startsWith("--") && args.base === null) args.base = a;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.base) throw new Error("missing BASE URL (first argument)");
  if (!/^https?:\/\//.test(args.base)) throw new Error("BASE URL must start with http:// or https://");
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) throw new Error("--timeout-ms must be a positive number");
  args.base = args.base.replace(/\/+$/, "");
  return args;
}

const failed = (e, timeoutMs) =>
  `request failed: ${e?.name === "TimeoutError" ? `timeout after ${timeoutMs} ms` : e?.message}`;

/** Runs both checks and returns { lines, ok }. `fetchImpl` is injected so the units drive it. */
export async function runSmoke({ base, timeoutMs, fetchImpl = fetch }) {
  const lines = [];
  let ok = true;
  const record = (check, why, passDetail) => {
    if (why) ok = false;
    lines.push(resultLine(check, !why, why ?? passDetail));
  };

  try {
    const r = await fetchImpl(`${base}/`, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    const html = await r.text();
    record("landing", checkLanding(r.status, html), `${DEMO_BUTTON_MARKER} present`);
  } catch (e) {
    record("landing", failed(e, timeoutMs));
  }

  try {
    const r = await fetchImpl(`${base}${DRY_RUN_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await r.json().catch(() => null);
    const why = checkSession(r.status, body);
    record("session", why, why ? undefined : `model ${body.model} (dry, no key minted)`);
  } catch (e) {
    record("session", failed(e, timeoutMs));
  }

  return { lines, ok };
}
