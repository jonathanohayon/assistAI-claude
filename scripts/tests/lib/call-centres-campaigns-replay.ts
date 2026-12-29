// Replays the examples shared with the call-centres app
// (scripts/tests/fixtures/call-centres-campaigns.json) on the real routes.
import assert from "node:assert/strict";

import type { AgentInput } from "../../../lib/call-centres-api/agent-input";
import { ONE, TWO, type Kit, type Planted, type Row } from "./call-centres-campaigns-kit";

type Given = { agent: Partial<AgentInput> | null; campaigns: Planted[]; sharedContacts: Record<string, { campaignId: string; count: number }[]> };
type Example = {
  name: string;
  request: { method: "GET" | "POST"; path: string; body?: unknown; session?: false; expectedAccount?: string };
  status: number;
  answer: Row;
  given?: Partial<Given>;
  made?: string[];
};
export type Shared = { given: Given; elsewhere: { campaigns: Planted[] }; examples: Example[]; later: unknown[] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NAMED = /campaign-[a-z-]*[a-z]/g;
const names: string[] = [];
/** The examples name their campaigns; the core's are UUIDs. One each, always the same. */
const uuidOf = (name: string) => {
  if (!names.includes(name)) names.push(name);
  return `00000000-0000-4000-9000-${(names.indexOf(name) + 1).toString(16).padStart(12, "0")}`;
};
const withIds = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(NAMED, uuidOf)) as T;

/**
 * Where an example shows some held, 0 is answered. Nothing else is changed.
 */
let heldRead = 0;
function nobodyHeld(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  for (const [key, inner] of Object.entries(value)) {
    if (key === "held" && inner !== 0) {
      assert.equal(inner, 4);
      heldRead++;
      (value as Row)[key] = 0;
    } else nobodyHeld(inner);
  }
}

/** The answer with the places the core makes itself replaced by their type. */
function typesAt(answer: Row, places: string[]): Row {
  const copy = structuredClone(answer);
  for (const place of places) {
    const keys = place.split(".");
    const last = keys.pop()!;
    const holder = keys.reduce<Row>((at, key) => at[key] as Row, copy);
    assert.ok(last in holder, `${place} is there`);
    holder[last] = typeof holder[last];
  }
  return copy;
}

export async function plantGiven(kit: Kit, shared: Shared, own: Partial<Given> = {}) {
  const given = withIds({ ...shared.given, ...own });
  await kit.wipe();
  const agent = given.agent && { purpose: given.agent.purpose, language: given.agent.language, successRule: given.agent.successRule, questions: given.agent.questions };
  await kit.setAgent(ONE, agent);
  await kit.setAgent(TWO, {});
  // The numbers still waiting in one campaign that others hold too.
  const phones = new Map<string, string[]>();
  for (const [from, others] of Object.entries(given.sharedContacts)) {
    const mine: string[] = [];
    for (const { campaignId, count } of others) {
      const numbers = Array.from({ length: count }, kit.newPhone);
      mine.push(...numbers);
      phones.set(campaignId, numbers);
    }
    phones.set(from, mine);
  }
  const brake = { by: ONE, at: "2026-12-03T09:00:00.000Z" };
  for (const c of given.campaigns) {
    const because = c.pausedBecause;
    // The reasons read again each time are made true, not written.
    const readAgain = because === "another_paused_by_tamara" || because?.startsWith("agent_");
    const window = because === "paused_by_tamara" ? { brake } : because && !readAgain ? { pausedBecause: because } : {};
    await kit.plant(ONE, c, { window, phones: phones.get(c.id) });
    if (because === "another_paused_by_tamara") await kit.plant(ONE, { ...c, id: uuidOf("campaign-held") }, { window: { brake } });
    if (because === "agent_missing") await kit.setAgent(ONE, null);
    if (because === "agent_outdated") await kit.outdate(ONE);
  }
  for (const c of withIds(shared.elsewhere.campaigns)) {
    await kit.plant(TWO, { ...c, progress: { ...c.progress, callableTotal: 4, remaining: 4 } }, { phones: phones.get(uuidOf("campaign-paused")) });
  }
}

/** How many were replayed. */
export async function replay(kit: Kit, shared: Shared, which: (example: Example) => boolean = () => true): Promise<number> {
  heldRead = 0;
  const wrong: string[] = [];
  let replayed = 0;
  let cursor: string | null = null;
  for (const [i, example] of shared.examples.entries()) {
    if (!which(example)) continue;
    replayed++;
    await plantGiven(kit, shared, example.given);
    const { method, session, expectedAccount } = example.request;
    let { path } = withIds(example.request);
    // A cursor is sent as it was given just before.
    if (cursor && path.includes("cursor=") && example.status === 200) path = path.replace(/cursor=[^&]*/, `cursor=${cursor}`);
    const expected = withIds(example.answer);
    nobodyHeld(expected);
    const headers: Record<string, string> = expectedAccount ? { "x-cc-expected-account": expectedAccount === "account-1" ? ONE : TWO } : {};
    const got = await kit.call(method, path.replace(/^\/api\/internal\/call-centres\/v1\//, ""), session === false ? null : ONE, example.request.body, headers);
    if (typeof got.json.nextCursor === "string") cursor = got.json.nextCursor;
    const made = example.made ?? [];
    try {
      assert.deepEqual({ status: got.status, json: typesAt(got.json, made) }, { status: example.status, json: typesAt(expected, made) });
      if (made.includes("campaign.createdAt")) assert.ok(!Number.isNaN(Date.parse(String((got.json.campaign as Row).createdAt))));
    } catch (e) {
      wrong.push(`#${i} ${example.name}: ${(e as Error).message}`);
    }
  }
  assert.deepEqual(wrong, [], wrong.join("\n\n"));
  assert.ok(heldRead > 0);
  assert.ok(names.every((name) => !UUID.test(name)));
  return replayed;
}
