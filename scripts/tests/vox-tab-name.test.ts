// The agent page's tab says the agent's name first (25/12), and only ever the signed-in account's own agent.
// Mock data only.   npx tsx scripts/tests/vox-tab-name.test.ts
import assert from "node:assert/strict";

import { voxAgentTabName } from "../../app/vox-site/[locale]/compte/account-source";
import { voxT } from "../../components/vox/i18n";
import type { ConnectorsPageView } from "../../lib/connectors/types";

const OWN = "11111111-1111-4111-8111-111111111111";
const page = (name: string) => ({ connectors: [{ id: OWN, name }] }) as unknown as ConnectorsPageView;
const deps = (user: string | null, name = "Conciergerie") => {
  const asked: string[] = [];
  return { asked, userId: async () => user, loadPage: async (id: string) => (asked.push(id), page(name)) };
};

async function main() {
  const mine = deps("me");
  assert.equal(await voxAgentTabName(OWN, mine), "Conciergerie");
  assert.deepEqual(mine.asked, ["me"], "read for the session's own account, nothing else");
  assert.equal(await voxAgentTabName("22222222-2222-4222-8222-222222222222", deps("me")), null, "an agent that is not theirs: no name");
  const out = deps(null);
  assert.equal(await voxAgentTabName(OWN, out), null, "signed out: no name");
  assert.deepEqual(out.asked, [], "and nothing read");
  assert.equal(await voxAgentTabName(OWN, deps("me", "  ")), null, "a blank name: « Réglages »");
  const down = { userId: async () => "me", loadPage: async () => Promise.reject(new Error("down")) };
  assert.equal(await voxAgentTabName(OWN, down), null, "a failed read never fails the page's title");
  for (const l of ["fr", "en"] as const) assert.equal(voxT(l)("account.meta.agentTitle", { name: "Conciergerie" }), "Conciergerie · Vox Tamara");
  console.log("vox-tab-name: all passed");
}
void main();
