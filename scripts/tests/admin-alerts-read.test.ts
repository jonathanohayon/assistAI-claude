// GET /api/admin/alerts read side (lib/admin-alerts-read.ts): the row → alert
// mapping, the limit bounds, and source guards (the route is admin-gated and
// both app_events readers share lib/recent-events.ts). Pure: no DB.
// The DB behaviour (auth, order, filters, no recipient in the JSON) is in
// scripts/tests/admin-alerts-db.test.ts. Mock data only.
// Run with:  npx tsx scripts/tests/admin-alerts-read.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

delete process.env.DATABASE_URL;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(ROOT + p, "utf8");

async function main() {
  const { toAdminAlert, parseAlertsLimit } = await import("../../lib/admin-alerts-read");

  const at = new Date("2026-12-01T10:00:00.000Z");
  const row = (message: string, metadata: Record<string, unknown>, userId: string | null = null) =>
    ({ message, metadata, userId, createdAt: at });

  // The shape, from the message alertAdmins writes.
  const a = toAdminAlert(
    row("Alerte admin « OpenAI API key rejected » → 2 destinataire(s)", {
      key: "openai_key_invalid",
      severity: "critical",
      recipients: 2,
      failed: 0,
      whatsappRecipients: 1,
      whatsappFailed: 1,
    }),
  );
  assert.deepEqual(a, {
    at: "2026-12-01T10:00:00.000Z",
    key: "openai_key_invalid",
    subject: "OpenAI API key rejected",
    severity: "critical",
    delivered: { email: true, whatsapp: false },
  });
  assert.ok(!("accountId" in a), "no accountId key when the row has none");

  // Warning severity, accountId, partial email failure still counts as delivered.
  const b = toAdminAlert(
    row("Alerte admin « New trial signup » → 3 destinataire(s)", {
      key: "trial_signup:00000000-0000-4000-8000-000000000001",
      severity: "warning",
      recipients: 3,
      failed: 2,
      whatsappRecipients: 0,
      whatsappFailed: 0,
    }, "00000000-0000-4000-8000-000000000001"),
  );
  assert.equal(b.severity, "warning");
  assert.equal(b.accountId, "00000000-0000-4000-8000-000000000001");
  assert.deepEqual(b.delivered, { email: true, whatsapp: false });

  // All sends failed → not delivered; missing counts → not delivered.
  assert.deepEqual(
    toAdminAlert(row("Alerte admin « x » → 1 destinataire(s)", { key: "k", recipients: 1, failed: 1 })).delivered,
    { email: false, whatsapp: false },
  );
  const bare = toAdminAlert(row("something else", {}));
  assert.equal(bare.subject, "something else", "unparsable message → the message as subject");
  assert.equal(bare.key, "");
  assert.equal(bare.severity, "critical", "default severity, as alertAdmins defaults");

  // A subject with « » or a newline inside still parses.
  assert.equal(
    toAdminAlert(row("Alerte admin « a « b » c\nd » → 1 destinataire(s)", { key: "k" })).subject,
    "a « b » c\nd",
  );

  // An old row with personal data in the subject or key is masked on read.
  const old = toAdminAlert(
    row("Alerte admin « Signup ana.mock@example.com +15550100123 » → 1 destinataire(s)", {
      key: "x:+15550100123",
      recipients: 1,
      failed: 0,
    }),
  );
  assert.equal(old.subject, "Signup [email] …0123");
  assert.equal(old.key, "x:…0123");

  // Only the listed fields: no counts, no metadata.
  assert.deepEqual(Object.keys(a).sort(), ["at", "delivered", "key", "severity", "subject"]);

  // Limit bounds: default 50, 1..200, junk → default.
  assert.equal(parseAlertsLimit(null), 50);
  assert.equal(parseAlertsLimit(""), 50);
  assert.equal(parseAlertsLimit("abc"), 50);
  assert.equal(parseAlertsLimit("0"), 1);
  assert.equal(parseAlertsLimit("-5"), 1);
  assert.equal(parseAlertsLimit("1"), 1);
  assert.equal(parseAlertsLimit("200"), 200);
  assert.equal(parseAlertsLimit("201"), 200);
  assert.equal(parseAlertsLimit("1e9"), 200);
  assert.equal(parseAlertsLimit("12.7"), 12);

  // Source guards.
  const route = read("app/api/admin/alerts/route.ts");
  assert.match(route, /await requireAdmin\(\)/, "the alerts route is admin-gated");
  assert.ok(!/export async function (POST|PUT|PATCH|DELETE)/.test(route), "read-only route");
  const internal = read("app/api/admin/internal-recent-events/route.ts");
  assert.match(internal, /requireInternalSecret\(req\)/, "internal route still INTERNAL_SECRET-gated");
  assert.match(internal, /queryRecentEvents\(/, "internal route reads through the shared query");
  assert.match(read("lib/admin-alerts-read.ts"), /queryRecentEvents\(/, "alerts read through the shared query");

  console.log("admin-alerts-read: OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
