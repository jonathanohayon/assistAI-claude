// The e-mail of lib/db/connection-lost.ts, given to it by instrumentation.ts.
// SERVER-ONLY.

import { alertAdmins } from "@/lib/alerts";

import { MAIL_EVERY_MS } from "./connection-lost";

export async function mailConnectionsLost(count: number): Promise<void> {
  await alertAdmins({
    key: "db_connections_lost",
    subject: "Database connections lost",
    body: `The site lost ${count} database connection(s) in about a minute and opens them again by itself. A restart of the database does this. If it comes back often, look at the database.`,
    dedupMs: MAIL_EVERY_MS,
    withoutDatabase: true,
  });
}
