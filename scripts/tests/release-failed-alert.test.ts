// The release-failed admin alerts' text (lib/connectors/number-claims.ts
// alertReleaseFailed): the claim id AND the number (E.164, admin-only: the
// admin releases it by hand at the provider from it); never an account id,
// an e-mail, a name or a SID. No DB, no network (the alert dep swapped).
import assert from "node:assert/strict";

import { alertReleaseFailed, numberClaimDeps } from "../../lib/connectors/number-claims";

type Sent = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const sent: Sent[] = [];
  numberClaimDeps.alert = async (a) => {
    sent.push({ key: a.key, subject: a.subject, body: a.body, severity: a.severity });
    return { delivered: true } as never;
  };
  const claimId = "00000000-0000-4000-8000-0000000000c1";

  await alertReleaseFailed(claimId, "+97225550971", "A connector number could not be released.");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].key, `connector_number_release_failed:${claimId}`, "the key: the claim id (dedup per claim, unchanged)");
  assert.equal(sent[0].subject, "Connector number: release failed");
  assert.equal(
    sent[0].body,
    `A connector number could not be released. Claim ${claimId}, number +97225550971. The number may still be billed; the connector-numbers cleanup retries it.`,
    "the body names the claim id and the number",
  );
  assert.equal(sent[0].severity, "warning", "warning by default");
  assert.ok(!/@|PN[0-9a-z]/i.test(sent[0].body), "no e-mail, no SID");

  await alertReleaseFailed(claimId, null, "What.", "critical");
  assert.equal(sent[1].body, `What. Claim ${claimId}, number unknown. The number may still be billed; the connector-numbers cleanup retries it.`, "no number known → said so");
  assert.equal(sent[1].severity, "critical");

  numberClaimDeps.alert = async () => {
    throw new Error("a swapped dep throws");
  };
  await alertReleaseFailed(claimId, "+97225550971", "Never throws."); // resolves
  console.log("ok: the release-failed alert names the claim id and the number; nothing else; never throws");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
