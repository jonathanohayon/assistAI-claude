// The REAL Google calendar client gives up at `timeout` on a server that never
// answers, after ONE request (its own retries don't multiply the limit). The
// reminders route relies on it; then the account isn't marked done
// (appointment-reminders-run-db.test.ts). Local server only.
// Run with:  npx tsx scripts/tests/reminders-calendar-limit.test.ts

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { calendar } from "@googleapis/calendar";
import { OAuth2Client } from "google-auth-library";

let requests = 0;
const server = createServer(() => void requests++); // never answers
server.listen(0, "127.0.0.1", async () => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: "mock", expiry_date: Date.now() + 3600_000 });
  const client = calendar({ version: "v3", auth, rootUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` });
  const started = Date.now();
  await assert.rejects(client.events.list({ calendarId: "primary" }, { timeout: 400 }));
  assert.ok(Date.now() - started >= 390, "not before the limit");
  assert.equal(requests, 1);
  console.log("reminders-calendar-limit: ok");
  process.exit(0);
});
