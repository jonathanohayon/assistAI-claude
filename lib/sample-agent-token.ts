// The sample agent's address, signed for ONE connector. Every call's questions reach the sample from the voice
// worker's one IP, so without this all accounts share one count. The web adds a short signature to the address it
// SERVES to the worker, while a call is prepared; the worker posts to the address as given (query included) and
// needs no change. The STORED address never changes: everything that compares it exactly (isSampleAgentUrl, the
// editor, the tester, the try account) still sees the plain one.
//
// The signature only chooses whose count a request uses. It opens nothing: without one, or with a wrong or expired
// one, the request is counted per IP as before. Key: HKDF of AUTH_SECRET (as lib/public-agent-test/handler.ts);
// no secret → no signature. SERVER-ONLY, no I/O.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import { isSampleAgentUrl } from "@/lib/sample-agent";

type Env = { AUTH_SECRET?: string };
/** Longer than any call. */
const TTL_SEC = 6 * 60 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let cached: { secret: string; key: Buffer } | null = null;
function keyOf(env: Env): Buffer | null {
  if (!env.AUTH_SECRET) return null;
  if (cached?.secret !== env.AUTH_SECRET) cached = { secret: env.AUTH_SECRET, key: Buffer.from(hkdfSync("sha256", env.AUTH_SECRET, Buffer.alloc(0), "tamara-sample-agent-connector-v1", 32)) };
  return cached.key;
}
const mac = (key: Buffer, connectorId: string, exp: string) => createHmac("sha256", key).update(`${connectorId}.${exp}`, "utf8").digest("base64url");

/** `url` with the connector's signature when it is the sample's exact address; any other address unchanged. */
export function signSampleUrl(url: string, connectorId: string, env: Env = process.env as Env, now = Date.now()): string {
  const key = keyOf(env);
  const id = connectorId.toLowerCase();
  if (!key || !isSampleAgentUrl(url) || !UUID_RE.test(id)) return url;
  const exp = String(Math.floor(now / 1000) + TTL_SEC);
  return `${url}?${new URLSearchParams({ c: id, e: exp, s: mac(key, id, exp) })}`;
}

/** The connector a request's address was signed for; null = not signed by us, or expired. */
export function signedSampleConnector(url: string, env: Env = process.env as Env, now = Date.now()): string | null {
  const key = keyOf(env);
  if (!key) return null;
  let q: URLSearchParams;
  try {
    q = new URL(url).searchParams;
  } catch {
    return null;
  }
  const [id, exp, sig] = [q.get("c") ?? "", q.get("e") ?? "", q.get("s") ?? ""];
  if (!UUID_RE.test(id) || !/^\d{1,12}$/.test(exp) || Number(exp) * 1000 <= now) return null;
  const want = Buffer.from(mac(key, id, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}
