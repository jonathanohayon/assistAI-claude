// The release-failed admin alerts' text (lib/connectors/number-claims.ts
// alertReleaseFailed): the claim id and the provider's reference (the admin
// releases it by hand there from it); never an account id, an e-mail, a name
// or the whole number. No DB, no network (the alert dep swapped).
import assert from "node:assert/strict";

import { alertReleaseFailed, numberClaimDeps } from "../../lib/connectors/number-claims";

type Sent = { key: string; subject: string; body: string; severity?: string };

async function main() {
  const sent: Sent[] = [];
  numberClaimDeps.alert = async (a) => {
    sent.push({ key: a.key, subject: a.subject, body: a.body, severity: a.severity });
    return { delivered: true } as never;
  };
  const NUMBER = { e164: "+97225550971", twilioSid: "PNmock71" };
  const claimId = "00000000-0000-4000-8000-0000000000c1";

  await alertReleaseFailed(claimId, NUMBER, "A connector number could not be released.");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].key, `connector_number_release_failed:${claimId}`, "the key: the claim id (dedup per claim, unchanged)");
  assert.equal(sent[0].subject, "Connector number: release failed");
  assert.equal(
    sent[0].body,
    `A connector number could not be released. Claim ${claimId}, number ending 71, provider reference PNmock71. The number may still be billed; the connector-numbers cleanup retries it.`,
    "the body names the claim id and the reference",
  );
  assert.equal(sent[0].severity, "warning", "warning by default");
  assert.ok(!/@|\+?\d{6,}/.test(sent[0].body.replace(claimId, "")), "no e-mail, never the whole number");

  await alertReleaseFailed(claimId, null, "What.", "critical");
  assert.equal(sent[1].body, `What. Claim ${claimId}, number unknown. The number may still be billed; the connector-numbers cleanup retries it.`, "no number known → said so");
  assert.equal(sent[1].severity, "critical");

  numberClaimDeps.alert = async () => {
    throw new Error("a swapped dep throws");
  };
  await alertReleaseFailed(claimId, NUMBER, "Never throws."); // resolves
  console.log("ok: the release-failed alert names the claim id and the reference; nothing else; never throws");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
