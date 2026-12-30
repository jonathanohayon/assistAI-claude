// POST /api/twilio/voice-bridge: the answer to the phone provider never waits
// for the event it records. No database, no network: the logger is a double.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import * as nodeModule from "node:module";

// registerHooks (Node >= 22.15) is missing from the repo's @types/node.
type ResolveHook = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: ResolveHook }) => void };

type Ev = { source: string; event: string; level?: string; metadata?: Record<string, unknown> };
const g = globalThis as unknown as { __log: (ev: Ev) => Promise<void> };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "@/lib/logger") return next(specifier, context);
    return { url: new URL("./fixtures/voice-bridge/mock-logger.ts", import.meta.url).href, shortCircuit: true };
  },
});

const TOKEN = "mock-token";
const URL_ = "https://app.example.test/api/twilio/voice-bridge";
const sign = (params: Record<string, string>) =>
  createHmac("sha1", TOKEN).update(URL_ + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");

async function main() {
  process.env.APP_URL = "https://app.example.test";
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../../app/api/twilio/voice-bridge/route");
  const call = async (params: Record<string, string>, signature: string | null = sign(params)) => {
    const res = await POST(
      new NextRequest(URL_, {
        method: "POST",
        body: new URLSearchParams(params).toString(),
        headers: { "content-type": "application/x-www-form-urlencoded", ...(signature ? { "x-twilio-signature": signature } : {}) },
      }),
    );
    return { status: res.status, type: res.headers.get("content-type"), body: await res.text() };
  };
  const soon = <T,>(p: Promise<T>) => {
    let t: NodeJS.Timeout;
    return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("the answer waited for the event")), 1500)))]).finally(() => clearTimeout(t));
  };
  const twiml = (user: string) => ({
    status: 200,
    type: "text/xml",
    body: `<Response><Dial><Sip>sip:${user}@ol4knn33uqv.sip.livekit.cloud;transport=tcp;edge=frankfurt</Sip></Dial></Response>`,
  });

  const whatsapp = { To: "whatsapp:+33199000001", From: "whatsapp:+33199000002" };
  const phone = { To: "+33199000001", From: "+33199000002" };
  const events: Ev[] = [];
  const printed: string[] = [];
  const realError = console.error;
  console.error = (...x: unknown[]) => void printed.push(x.join(" "));
  const realSetTimeout = globalThis.setTimeout;
  try {
    // Without a token nothing is checked nor recorded.
    delete process.env.TWILIO_AUTH_TOKEN;
    g.__log = async (ev) => void events.push(ev);
    assert.deepEqual(await call(phone, null), twiml("+33199000001"));
    assert.equal(events.length, 0);

    process.env.TWILIO_AUTH_TOKEN = TOKEN;
    const loggers: Array<[string, () => Promise<void>]> = [
      ["written", async () => {}],
      ["never written", () => new Promise<void>(() => {})],
      ["refused", () => Promise.reject(new Error("mock"))],
    ];
    for (const [name, write] of loggers) {
      g.__log = (ev) => (events.push(ev), write());
      for (const mode of [undefined, "enforce"]) {
        if (mode) process.env.TWILIO_SIGNATURE_MODE = mode;
        else delete process.env.TWILIO_SIGNATURE_MODE;
        events.length = 0;
        assert.deepEqual(await soon(call(whatsapp)), twiml("whatsapp:+33199000001"), `${name}, WhatsApp`);
        assert.deepEqual(await soon(call(phone)), twiml("+33199000001"), `${name}, phone`);
        const wrong = await soon(call(phone, "wrong"));
        if (mode) assert.deepEqual([wrong.status, wrong.body], [403, "Forbidden"], name);
        else assert.deepEqual(wrong, twiml("+33199000001"), name);
        assert.deepEqual(
          events.map((e) => [e.source, e.event, e.level, e.metadata]),
          [
            ["web", "twilio_signature_valid", "info", { toNumber: whatsapp.To, enforce: Boolean(mode) }],
            ["web", "twilio_signature_valid", "info", { toNumber: phone.To, enforce: Boolean(mode) }],
            ["web", "twilio_signature_invalid", "error", { toNumber: phone.To, enforce: Boolean(mode) }],
          ],
          `${name}: one event per request`,
        );
      }
    }
    delete process.env.TWILIO_SIGNATURE_MODE;
    await new Promise((r) => setImmediate(r));
    assert.equal(printed.filter((l) => l.startsWith("[voice-bridge] event not written: twilio_signature_")).length, 6, "a refused event is said");

    // An event still not written after 10 s is said once, by its name only.
    printed.length = 0;
    const waits: Array<[number | undefined, () => void]> = [];
    globalThis.setTimeout = ((fn: () => void, ms?: number) => (waits.push([ms, fn]), { unref() {} })) as unknown as typeof setTimeout;
    g.__log = () => new Promise<void>(() => {});
    await call(whatsapp);
    globalThis.setTimeout = realSetTimeout;
    const late = waits.filter(([ms]) => ms === 10_000);
    assert.equal(late.length, 1);
    late[0]![1]();
    assert.deepEqual(printed, ["[voice-bridge] event not written after 10 s: twilio_signature_valid"]);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    console.error = realError;
  }
  console.log("ok: voice-bridge answers without waiting for its event; same answers, same events");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
