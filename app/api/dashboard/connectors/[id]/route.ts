import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId, sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { loadConnectorDetail } from "@/lib/connectors/detail";
import { LEGACY_CONNECTOR_ID } from "@/lib/connectors/legacy";
import { connectorVoiceChoice } from "@/lib/connectors/voice-choice";
import { connectorsWriteGate, jsonBody, respond } from "@/lib/connectors/route-gate";
import { parseConnectorPatch } from "@/lib/connectors/validate";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";
import { deleteConnector, patchConnector } from "@/lib/connectors/write";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

// GET (B7, read only; the PATCH's auth: the session's own account, or an
// admin's ?asUserId; NOT behind CONNECTORS_WRITE, like the list GET)
//   → 200 ConnectorDetail (lib/connectors/types.ts): the list's card + { url,
//   voiceConfig } (the customer's own saved address; voice_config as stored).
//   "legacy" → the derived card + the account-level url / voice. Plus
//   `voiceChoice` (TenantVoiceChoice | null): the connector's voice choice on
//   the engine its calls run on (no own voice / legacy: the account's). NEVER the
//   secret (secretSet only). 401 signed out, 403 a non-admin's ?asUserId,
//   404 not_found (unknown, soft-deleted, another account's, not a uuid).
export async function GET(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return unverifiedRefusal();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  const admin = await sessionIsAdmin();
  const detail = await loadConnectorDetail(r.userId, id, { adminViewer: admin });
  if (!detail) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // The receptionist's voiceChoice shape (our ids, samples of the engine the
  // connector's calls run on; lib/connectors/voice-choice.ts).
  const voiceChoice = await connectorVoiceChoice(r.userId, id === LEGACY_CONNECTOR_ID ? null : id, admin);
  return NextResponse.json({ ...detail, voiceChoice });
}

// B4, behind CONNECTORS_WRITE (off → 404 connectors_write_off). Tenant
// scope; ?asUserId= for admins. [id] = a connector uuid, or "legacy" (the
// derived card: a PATCH converts it into a real row first).
//
// PATCH { name?, url?, mode?, voiceConfig?, enabled?, rotateSecret?, acknowledgeLegacyConversion? }
//   omitted = kept; the number can't be changed (400 number_not_editable).
//   A voiceConfig.voiceId the call can't speak live (not one of the picker's
//   options: lib/voice/catalogue.ts voiceSpeakableLive) → 400
//   { error: "invalid_voice_config", fields: ["voiceId: not speakable live"] },
//   nothing written, admins too; a PATCH without a voiceId is never checked.
//   → 200 { connector, generatedSecret? (rotateSecret only), legacyConvertedId?, page }.
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const gate = await connectorsWriteGate(req);
  if (!gate.ok) return gate.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(gate.actor.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const { id } = await ctx.params;
  const parsed = parseConnectorPatch(await jsonBody(req));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, fields: parsed.fields }, { status: 400 });
  // voiceConfig.voiceId arrives as the voice's SLUG (issue #666): our catalogue id from here on
  // (lib/voice/voice-slugs.ts; our id itself still taken for one release; an unknown slug stays as
  // sent and is refused like an unknown id, 400 invalid_voice_config).
  return respond(await patchConnector(gate.actor, id, { ...parsed.value, ...(parsed.value.voiceConfig ? { voiceConfig: withWireVoiceId(parsed.value.voiceConfig) } : {}) }));
}

// DELETE → 200 { deletedId, numberKept, numberRelease?, page }. A SOFT delete
// (lib/connectors/write.ts deleteConnector): the row is kept with deleted_at,
// its number cleared and its secret wiped. A deleted connector is never
// listed, routed, counted, edited or tested (404).
// The number (B5's release rule): bought through a B5 claim → RELEASED after
// the commit, numberKept: false, numberRelease "released" ("pending" when the
// release failed: an admin alert, the cleanup retries; still 200); any other
// number stays on the account, numberKept: true (no numberRelease).
//   409 first_connector_active (lib/connectors/deletable.ts), 409 legacy_not_deletable, 404 not_found.
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const gate = await connectorsWriteGate(req);
  if (!gate.ok) return gate.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(gate.actor.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const { id } = await ctx.params;
  return respond(await deleteConnector(gate.actor, id));
}
