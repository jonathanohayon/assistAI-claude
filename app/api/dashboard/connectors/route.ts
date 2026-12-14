import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId, sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { loadConnectorsPage } from "@/lib/connectors/page";
import { connectorsWriteGate, jsonBody, respond } from "@/lib/connectors/route-gate";
import { parseConnectorCreate } from "@/lib/connectors/validate";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";
import { createConnector } from "@/lib/connectors/write";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

// GET /api/dashboard/connectors (B1, read only) → ConnectorsPageView
// (lib/connectors/types.ts). Tenant scope; ?asUserId= for admins.
//   connectors: the account's rows, else (ZERO rows) the derived legacy card
//     from tools_config.clientAgent when it is enabled with a url;
//   limits { max, used, inTrial }; canAdd { ok, reason? };
//   legacyConversion { willConvert, numberE164 } (B4).
// The secret is never returned (secretSet only). Nothing is written.
// B7: states setup_incomplete (+ setupIssue) / unreachable, lastCallAt; the
// admin-written numberLabel only for an admin session (own or ?asUserId).
export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return unverifiedRefusal();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const page = await loadConnectorsPage(r.userId, { adminViewer: await sessionIsAdmin() });
  if (!page) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(page);
}

// POST /api/dashboard/connectors (B4, behind CONNECTORS_WRITE) — create.
//   { name, url, mode, phoneNumberId?, voiceConfig?, enabled?, acknowledgeLegacyConversion? }
//   phoneNumberId absent / null → a numberless connector (it counts toward
//   the limits); its number is attached later by POST …/numbers/claim.
//   → 201 { connector, generatedSecret (ONCE), legacyConvertedId?, page }.
// Refusals: lib/connectors/write.ts createConnector (codes in the PR / below);
//   a voiceConfig.voiceId the call can't speak live (not one of the picker's
//   options: lib/voice/catalogue.ts voiceSpeakableLive) → 400
//   { error: "invalid_voice_config", fields: ["voiceId: not speakable live"] }, admins too.
export async function POST(req: NextRequest) {
  const gate = await connectorsWriteGate(req);
  if (!gate.ok) return gate.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(gate.actor.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const parsed = parseConnectorCreate(await jsonBody(req));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, fields: parsed.fields }, { status: 400 });
  // voiceConfig.voiceId arrives as the voice's SLUG (issue #666): our catalogue id from here on
  // (lib/voice/voice-slugs.ts; our id itself still taken for one release; an unknown slug stays as
  // sent and is refused like an unknown id, 400 invalid_voice_config).
  return respond(await createConnector(gate.actor, { ...parsed.value, ...(parsed.value.voiceConfig ? { voiceConfig: withWireVoiceId(parsed.value.voiceConfig) } : {}) }));
}
