// The receptionist's live test plays the panel's UNSAVED draft voice (« test
// what you see »). SERVER-ONLY, PURE (no DB, no env): ONE function used by
// both sides of the web, so they can never disagree:
//   - the token route (lib/live-test/handler.ts), before signing;
//   - the call config the worker reads for that session
//     (lib/agent/session-config/inbound.ts, the `voiceTest` param with
//     scope "reception"): the draft is RE-VALIDATED there, never trusted.
// Never writes anything.
//
// The draft has the vox microphone test's profile shape (one draft shape for
// both sites, lib/live-test/voice-test.ts): { voiceId?, style?: { speed?,
// warmth?, emotion? }, language? }, its keys being tamara-voice's
// TENANT_VOICE_KEYS / STYLE_SETTINGS / STYLE_STOPS. On the reception line
// only `voiceId` and `style.speed` are HONOURED: a reception call serves no
// warmth / emotion / language from the voice (the account route passes no
// stored v2 to the engine settings), so a test applying them would sound
// unlike a real call. They are REFUSED (400), never silently dropped;
// engine / model are refused as in the vox body.
//
// Then the draft is translated to the reception panel's v1 patch (voiceId →
// voiceId; style.speed, a stop 0..4 → pace by SPEED_STOP_TO_PACE, the inverse
// of the save's PACE_TO_SPEED_STOP) and run through THE reception save's gate
// in DRY RUN (lib/voice/reception-v2-write.ts planReceptionVoiceV2Write): the
// same 400 / 403 as a save; on success the voice the save WOULD store (the
// draft merged over the stored voice) and its columns, which are only served
// to the test session, never stored.

import { SPEED_STOP_TO_PACE, STYLE_SETTINGS, STYLE_STOPS, TENANT_VOICE_KEYS, type StyleStop, type VoiceV2 } from "tamara-voice";

import { RECEPTION_DRAFT_SCOPE } from "@/lib/live-test/policy";
import { planReceptionVoiceV2Write, type InboundColumns } from "@/lib/voice/reception-v2-write";

export { RECEPTION_DRAFT_SCOPE };

/** The draft keys a reception call does not serve: refused, never dropped. */
const NOT_SERVED = "not served on this line";

export type ReceptionDraftRefusal = { ok: false; status: number; body: { error: string; fields: string[] } };

const refuse = (fields: string[], status = 400): ReceptionDraftRefusal => ({ ok: false, status, body: { error: "invalid_voice_config", fields } });

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The vox-shape draft → the reception panel's v1 patch, or a 400. The
 * returned `draft` is a JSON copy of the accepted keys (what the token signs).
 */
export function receptionDraftV1Patch(
  profile: unknown,
): { ok: true; v1Patch: { voiceId?: unknown; pace?: string }; draft: Record<string, unknown> } | ReceptionDraftRefusal {
  if (!isPlainObject(profile)) return refuse(["voice: not an object"]);
  const tenantKeys = TENANT_VOICE_KEYS as readonly string[];
  const fields: string[] = [];
  for (const k of Object.keys(profile)) {
    if (!tenantKeys.includes(k)) fields.push(`voice.${k}: unknown`);
    else if (k === "engine" || k === "model") fields.push(`voice.${k}: not allowed`);
    else if (k === "language") fields.push(`voice.language: ${NOT_SERVED}`);
  }
  const style = profile.style;
  let speed: StyleStop | undefined;
  if (style !== undefined) {
    if (!isPlainObject(style)) fields.push("voice.style: not an object");
    else {
      const settings = STYLE_SETTINGS as readonly string[];
      for (const k of Object.keys(style)) {
        if (!settings.includes(k)) fields.push(`voice.style.${k}: unknown`);
        else if (k !== "speed") fields.push(`voice.style.${k}: ${NOT_SERVED}`);
      }
      if (style.speed !== undefined) {
        if (!(STYLE_STOPS as readonly unknown[]).includes(style.speed)) fields.push("voice.style.speed: not a stop");
        else speed = style.speed as StyleStop;
      }
    }
  }
  if (fields.length) return refuse(fields);
  const v1Patch: { voiceId?: unknown; pace?: string } = {};
  const draft: Record<string, unknown> = {};
  if ("voiceId" in profile && profile.voiceId !== undefined) {
    v1Patch.voiceId = profile.voiceId;
    draft.voiceId = JSON.parse(JSON.stringify(profile.voiceId));
  }
  if (speed !== undefined) {
    v1Patch.pace = SPEED_STOP_TO_PACE[speed];
    draft.style = { speed };
  }
  return { ok: true, v1Patch, draft };
}

export type ReceptionDraftInput = {
  /** The vox-shape draft, as received (the token body's `profile` / the marker's). */
  profile: unknown;
  /** agent_configs.voice_config as stored. */
  storedVoiceConfig: unknown;
  /** The account's legacy voice columns as stored. */
  storedColumns: InboundColumns;
  /** The reception save's notion: the account's role (lib/voice/route-writes.ts isAdmin). */
  actor: "tenant" | "admin";
};

export type ReceptionDraftResult =
  | { ok: true; draft: Record<string, unknown>; voiceConfig: VoiceV2; columns: InboundColumns }
  | ReceptionDraftRefusal
  | { ok: false; status: number; body: unknown };

/**
 * THE gate, in dry run: the shape, the translation, then the reception
 * save's own plan. Nothing is stored by anyone: the caller only reads the
 * result.
 */
export function planReceptionDraft(input: ReceptionDraftInput): ReceptionDraftResult {
  const shaped = receptionDraftV1Patch(input.profile);
  if (!shaped.ok) return shaped;
  const plan = planReceptionVoiceV2Write({
    storedVoiceConfig: input.storedVoiceConfig,
    storedColumns: input.storedColumns,
    v1Patch: shaped.v1Patch,
    actor: input.actor,
  });
  if (!plan.ok) return plan;
  return { ok: true, draft: shaped.draft, voiceConfig: plan.voiceConfig, columns: plan.columns };
}

/** The actor of a reception draft: the account's role, as the dashboard save decides it. */
export const receptionDraftActor = (role: string | null | undefined): "tenant" | "admin" => (role === "admin" ? "admin" : "tenant");

/** The decoded `voiceTest` marker, as far as this side reads it. */
export type ReceptionDraftMarker = { connectorId: string | null; scope?: string; profile: Record<string, unknown> } | null;

/**
 * The session config's entry: the account row THIS session's voice is
 * built from. Returns null (serve the stored row, today's code path exactly)
 * unless the marker has scope "reception", no connectorId, and the call is on
 * the ACCOUNT route (not a connector). A refused draft or any throw → null:
 * the STORED voice is served, never a failed config. The row passed in is
 * never mutated: a concurrent real call on the same account reads its own.
 */
export function receptionDraftSessionRow<R extends InboundColumns & { voiceConfig?: unknown }>(
  marker: ReceptionDraftMarker,
  routeKind: string,
  row: R,
  role: string | null | undefined,
): R | null {
  if (!marker || marker.scope !== RECEPTION_DRAFT_SCOPE || marker.connectorId || routeKind === "connector") return null;
  try {
    const r = planReceptionDraft({
      profile: marker.profile,
      storedVoiceConfig: row.voiceConfig ?? null,
      storedColumns: row,
      actor: receptionDraftActor(role),
    });
    if (!r.ok) return null;
    return { ...row, ...r.columns, voiceConfig: r.voiceConfig } as R;
  } catch {
    return null;
  }
}
