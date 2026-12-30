// PATCH /api/vox/connectors/[id]/save: ONE request, ONE transaction for a vox
// agent (today's connector PATCH) and its voice (today's « Voix et style »
// PATCH). SERVER-ONLY; every I/O injected (the route wires the real ones,
// the unit suite fakes, the DB suite the real database).
// Contract (body, answers): lib/connectors/agent-save-contract.ts.
//
// Order:
//   1. the connector routes' gate (connectorsWriteGate: 401, the verified
//      e-mail 403, ?asUserId for admins, CONNECTORS_WRITE), then the vox
//      site guard (404);
//   2. the envelope { agent, voice? }, then `agent` by today's
//      parseConnectorPatch (400 as today);
//   3. `voice` ABSENT → exactly today's connector PATCH (patchConnector);
//   4. `voice` present → patchConnector with a step (PatchStep): the
//      connector's checks run first (its refusals answer as today), then the
//      voice save's checks (prepareConnectorVoiceSave: its rate limit consumed
//      there, once, as today), then ONE transaction writes the connector and
//      the voice's compare-and-set (on the voice those checks read). ANY voice
//      refusal, a stale compare-and-set included, keeps nothing: nothing
//      half-written.
// Rate limits: the connector PATCH has none today; the voice save's
// SAVE_LIMIT is consumed once, after the agent part passed its checks.

import type { NextRequest } from "next/server";

import { prepareConnectorVoiceSave, type ConnectorVoiceDeps, type ConnectorVoiceSavePlan, type ConnectorVoiceTarget } from "@/lib/voice/connector-voice-save";

import { AGENT_SAVE_STALE_SENTENCE_KEY } from "./agent-save-contract";
import { parseConnectorPatch, type ConnectorPatch } from "./validate";
import { PATCH_ROLLED_BACK, type ConnectorActor, type PatchStep, type Tx, type WriteOutcome } from "./write";

export interface AgentSaveDeps {
  /** connectorsWriteGate (lib/connectors/route-gate.ts). */
  gate(req: NextRequest): Promise<{ ok: true; actor: ConnectorActor } | { ok: false; response: Response }>;
  /** siteOnlyRefusal(userId, ["vox"]) (lib/api/site-guard.ts). */
  siteRefusal(userId: string): Promise<Response | null>;
  /** patchConnector (lib/connectors/write.ts). */
  patch(a: ConnectorActor, id: string, patch: ConnectorPatch, step?: PatchStep): Promise<WriteOutcome>;
  /** users.site of the account (voiceAccountSite). */
  accountSite(userId: string): Promise<string | null>;
  /** The voice save's I/O (connectorVoiceDbDeps); its `write` is NOT used: writeIn below. */
  voice: ConnectorVoiceDeps;
  /** The voice compare-and-set on the transaction (connectorVoiceWriteIn). */
  writeIn(tx: Tx, userId: string, connectorId: string, expected: unknown, next: unknown): Promise<boolean>;
}

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status: number) => Response.json(body, { status, headers: NO_STORE });
const respond = (o: WriteOutcome) => Response.json(o.body, { status: o.status });
const notFound = () => new Response(null, { status: 404, headers: NO_STORE });

/** A voice 409 stale gains the vox sentence; any other answer is passed as is. */
async function withStaleSentence(r: Response): Promise<Response> {
  if (r.status !== 409) return r;
  const body = (await r.clone().json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || body.error !== "stale") return r;
  return json({ ...body, sentenceKey: AGENT_SAVE_STALE_SENTENCE_KEY }, 409);
}

const ENVELOPE_KEYS = ["agent", "voice"];

export async function voxAgentSave(req: NextRequest, id: string, deps: AgentSaveDeps): Promise<Response> {
  const gate = await deps.gate(req);
  if (!gate.ok) return gate.response;
  const actor = gate.actor;
  const siteRefusal = await deps.siteRefusal(actor.userId);
  if (siteRefusal) return siteRefusal;

  const raw: unknown = await req.json().catch(() => undefined);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return json({ error: "invalid_body", fields: [] }, 400);
  const envelope = raw as Record<string, unknown>;
  const unknownKeys = Object.keys(envelope).filter((k) => !ENVELOPE_KEYS.includes(k));
  if (unknownKeys.length || !("agent" in envelope)) return json({ error: "invalid_body", fields: unknownKeys.length ? unknownKeys : ["agent"] }, 400);
  const parsed = parseConnectorPatch(envelope.agent);
  if (!parsed.ok) return json({ error: parsed.error, fields: parsed.fields }, 400);

  // The voice untouched (no key): today's connector PATCH, nothing else.
  if (!("voice" in envelope)) return respond(await deps.patch(actor, id, parsed.value));

  // One voice writer per save: the voice section, never agent.voiceConfig too.
  if (parsed.value.voiceConfig !== undefined) return json({ error: "invalid_body", fields: ["voiceConfig"] }, 400);

  // The voice body through today's reader (readVoiceSaveBody: keys, types, 4 KB).
  const voiceReq = new Request(req.url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(envelope.voice) });
  const viewer: ConnectorVoiceTarget["viewer"] = actor.viaAsUserId && actor.sessionIsAdmin ? "admin" : "tenant";
  const connectorId = id.toLowerCase();

  let voiceRefusal: Response | null = null;
  let plan: ConnectorVoiceSavePlan | null = null;
  /** What the voice's write met inside the transaction, answered after its rollback. */
  let missed: { stale: true } | { error: unknown } | null = null;
  const refuse = (r: Response) => {
    voiceRefusal = r;
    return "rollback" as const;
  };
  const failed = async (e: unknown) => {
    await deps.voice.logError(actor.userId, e).catch(() => {});
    return json({ error: "unavailable" }, 503);
  };
  const step: PatchStep = {
    prepare: async () => {
      let site: string | null;
      try {
        site = await deps.accountSite(actor.userId);
      } catch (e) {
        return refuse(await failed(e));
      }
      // Today's vox voice route: a vox account only (an admin twin reads the site for M3 only).
      if (viewer === "tenant" && site !== "vox") return refuse(notFound());
      const prepared = await prepareConnectorVoiceSave(voiceReq, { userId: actor.userId, connectorId, viewer, site }, deps.voice);
      if (!prepared.ok) return refuse(await withStaleSentence(prepared.response));
      plan = prepared.plan;
      return "commit";
    },
    write: async (tx) => {
      try {
        if (await deps.writeIn(tx, actor.userId, connectorId, plan!.stored, plan!.next)) return "commit";
        missed = { stale: true };
      } catch (e) {
        missed = { error: e };
      }
      return "rollback";
    },
  };

  const out = await deps.patch(actor, id, parsed.value, step);
  if (!out.ok) {
    if (out.body.error !== PATCH_ROLLED_BACK.body.error) return respond(out);
    const miss = missed as { stale: true } | { error: unknown } | null;
    if (!miss) return (voiceRefusal as Response | null) ?? respond(out);
    if ("error" in miss) return failed(miss.error);
    try {
      return await withStaleSentence(await (plan as ConnectorVoiceSavePlan | null)!.stale());
    } catch (e) {
      return failed(e);
    }
  }
  const committed = plan as ConnectorVoiceSavePlan | null;
  if (!committed) return respond(out); // unreachable: a committed voice step always set the plan

  // After the commit: the voice's fresh view, as today's voice PATCH answers it.
  let after: Response;
  try {
    after = await committed.after();
  } catch (e) {
    after = await failed(e);
  }
  if (after.status !== 200) return after;
  return Response.json({ ...out.body, view: await after.json() }, { status: out.status, headers: NO_STORE });
}
