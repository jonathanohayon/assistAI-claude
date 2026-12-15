// Pure helpers for scripts/smoke/landing-demo.mjs (the post-deploy smoke of
// the landing voice demo). No network here except runSmoke's injected fetch;
// scripts/tests/smoke-landing-demo.test.ts covers them against a local mock.

/** The marker the demo button carries in the served HTML (components/VoiceAgent.tsx). */
export const DEMO_BUTTON_MARKER = "data-voice-demo-button";
/** The dry-run header (lib/demo-session.ts SMOKE_DRY_RUN_HEADER). */
export const DRY_RUN_HEADER = "x-smoke-dry-run";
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
      out[k] = SECRET_KEY.test(k) && k !== "api_key_configured" ? "[redacted]" : redact(v);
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

/** The `model` query parameter of a WebRTC URL, or null. */
export function modelFromWebrtcUrl(url) {
  if (typeof url !== "string") return null;
  try {
    return new URL(url).searchParams.get("model");
  } catch {
    return null;
  }
}

/**
 * Session check on the dry-run answer: 200, a dry run (no minted key), the
 * provider key configured, the expected model in the WebRTC URL. null = pass.
 * Never returns any value from the body except the model id.
 */
export function checkSession(status, body, expectedModel) {
  if (status !== 200) return `POST /api/session answered ${status}`;
  if (!body || typeof body !== "object") return "answer is not JSON";
  if ("value" in body || "client_secret" in body) {
    return "answer carries a client secret: not a dry run (a deploy without the dry-run mode minted a key)";
  }
  if (body.dry_run !== true) return "answer is not a dry run";
  if (body.api_key_configured !== true) return "provider API key not configured on the server";
  const model = modelFromWebrtcUrl(body.webrtc_url);
  if (model === null) return "no model in webrtc_url";
  if (model !== expectedModel) return `model ${model} in webrtc_url, expected ${expectedModel}`;
  return null;
}

/** Reads the command line. Throws a usage message on a missing argument. */
export function parseArgs(argv, env) {
  const args = { base: null, model: null, timeoutMs: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--model") args.model = argv[++i] ?? null;
    else if (a === "--timeout-ms") args.timeoutMs = Number(argv[++i]);
    else if (!a.startsWith("--") && args.base === null) args.base = a;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!args.base) throw new Error("missing BASE URL (first argument)");
  if (!/^https?:\/\//.test(args.base)) throw new Error("BASE URL must start with http:// or https://");
  if (!args.model) throw new Error("missing --model <expected demo model id>");
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) throw new Error("--timeout-ms must be a positive number");
  if (!env.INTERNAL_SECRET) throw new Error("INTERNAL_SECRET not set in the environment");
  args.base = args.base.replace(/\/+$/, "");
  return args;
}

/**
 * Runs both checks and returns { lines, ok }. `fetchImpl` is injected so the
 * units drive it; the secret only ever goes into the request header.
 */
export async function runSmoke({ base, model, timeoutMs, secret, fetchImpl = fetch }) {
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
    record("landing", `request failed: ${e?.name === "TimeoutError" ? `timeout after ${timeoutMs} ms` : e?.message}`);
  }

  try {
    const r = await fetchImpl(`${base}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-internal-secret": secret, [DRY_RUN_HEADER]: "1" },
      body: JSON.stringify({ demo: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await r.json().catch(() => null);
    record("session", checkSession(r.status, body, model), `model ${model} (dry run, no key minted)`);
  } catch (e) {
    record("session", `request failed: ${e?.name === "TimeoutError" ? `timeout after ${timeoutMs} ms` : e?.message}`);
  }

  return { lines, ok };
}
