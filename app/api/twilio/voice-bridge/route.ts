import { NextRequest } from "next/server";

import { logEvent, type LogEvent } from "@/lib/logger";
import { candidateUrls, isValidTwilioSignature } from "@/lib/twilio-signature";

// Twilio Voice webhook → LiveKit SIP bridge.
//
// Twilio POSTs an inbound call here (application/x-www-form-urlencoded). We
// answer with TwiML that <Dial>s the shared LiveKit SIP trunk, which fans the
// call out to the agent worker. This single bridge serves BOTH channels:
//   - PSTN  : `To`/`From` are plain E.164 → SIP user part is the bare number.
//   - WhatsApp: Twilio prefixes `To`/`From` with `whatsapp:` → we re-attach the
//     `whatsapp:` prefix to the SIP user part so LiveKit→worker can detect the
//     channel and pick WhatsApp-specific behaviour. Tenant resolution then
//     matches the prefixed phone_numbers row (see resolveTenantByPhone).
//
// Returns TwiML XML (Content-Type text/xml), status 200.
//
// Auth: X-Twilio-Signature (lib/twilio-signature). Without it anyone could
// POST here and get calls bridged into our SIP trunk on our bill. Checked
// whenever TWILIO_AUTH_TOKEN is set. Log-only by default: one wrong public
// URL in enforce mode would cut every inbound call. Set
// TWILIO_SIGNATURE_MODE=enforce once a real call has logged
// twilio_signature_valid.

// Shared LiveKit inbound SIP trunk host. No exported constant exists elsewhere
// in the repo (lib/livekit-sip.ts drives the trunk via the server SDK using
// LIVEKIT_URL + trunk SID, not a SIP host), so it lives here as the single
// source for the dial target. transport=tcp + edge=frankfurt mirror the
// inbound media region used for the Twilio trunk.
const SIP_TRUNK_HOST = "ol4knn33uqv.sip.livekit.cloud";
const SIP_PARAMS = ";transport=tcp;edge=frankfurt";

/**
 * Detect the WhatsApp channel and return the bare E.164 number plus whether the
 * `whatsapp:` prefix was present. Sanitizes to digits and a single leading `+`
 * to prevent TwiML/SIP injection — anything else yields an empty number.
 */
function parseTwilioAddress(raw: string): {
  isWhatsApp: boolean;
  number: string;
} {
  const trimmed = (raw ?? "").trim();
  const isWhatsApp = trimmed.startsWith("whatsapp:");
  const bare = isWhatsApp ? trimmed.slice("whatsapp:".length) : trimmed;
  // Keep only digits and a single leading "+". E.164 is all we ever expect.
  const cleaned = bare.replace(/[^\d+]/g, "");
  const number = cleaned.startsWith("+")
    ? `+${cleaned.slice(1).replace(/\+/g, "")}`
    : cleaned.replace(/\+/g, "");
  return { isWhatsApp, number };
}

/** Past this, the console says the event isn't written yet. */
const LATE_MS = 10_000;

/** Writes the event without making the answer wait for it. Never throws. */
function recordLater(ev: LogEvent): void {
  const late = setTimeout(() => console.error(`[voice-bridge] event not written after ${LATE_MS / 1000} s: ${ev.event}`), LATE_MS);
  late.unref();
  void logEvent(ev)
    .catch(() => console.error(`[voice-bridge] event not written: ${ev.event}`))
    .finally(() => clearTimeout(late));
}

export async function POST(req: NextRequest): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const to = form ? String(form.get("To") ?? "") : "";
  const from = form ? String(form.get("From") ?? "") : "";

  const authToken = process.env.TWILIO_AUTH_TOKEN ?? "";
  if (authToken) {
    const params: Record<string, string> = {};
    form?.forEach((v, k) => {
      if (typeof v === "string") params[k] = v;
    });
    const valid = isValidTwilioSignature({
      authToken,
      signature: req.headers.get("x-twilio-signature"),
      urls: candidateUrls(
        req.nextUrl.pathname + req.nextUrl.search,
        req.headers,
        process.env.APP_URL,
      ),
      params,
    });
    const enforce = process.env.TWILIO_SIGNATURE_MODE === "enforce";
    recordLater({
      source: "web",
      event: valid ? "twilio_signature_valid" : "twilio_signature_invalid",
      message: valid
        ? "Signature Twilio valide sur voice-bridge"
        : `Signature Twilio invalide sur voice-bridge${enforce ? " — refusé" : " — mode log"}`,
      level: valid ? "info" : "error",
      metadata: { toNumber: to, enforce },
    });
    if (!valid && enforce) return new Response("Forbidden", { status: 403 });
  }

  // Channel is WhatsApp if either leg carries the whatsapp: prefix. The dialed
  // number drives the SIP user part; the caller leg only informs the channel.
  const calledNumber = parseTwilioAddress(to);
  const caller = parseTwilioAddress(from);
  const isWhatsApp = calledNumber.isWhatsApp || caller.isWhatsApp;

  const prefix = isWhatsApp ? "whatsapp:" : "";
  const sipUri = `sip:${prefix}${calledNumber.number}@${SIP_TRUNK_HOST}${SIP_PARAMS}`;

  const twiml = `<Response><Dial><Sip>${sipUri}</Sip></Dial></Response>`;

  return new Response(twiml, {
    status: 200,
    headers: { "Content-Type": "text/xml" },
  });
}
