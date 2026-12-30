// Read by scripts/tests/transaction-reads-on-tx.test.ts, never run.
import { db } from "@/lib/db";
import { getTileToggles } from "@/lib/tile-toggles";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const direct = async () => db.execute("SELECT 1");
const passed = async (on: Pick<Tx, "execute"> = db) => on.execute("SELECT 1");
const named = async () => getTileToggles("mock");

export const samples = [
  () => db.transaction(async () => db.execute("SELECT 1")), // no
  () => db.transaction(async () => direct()), // no
  () => db.transaction(async () => passed()), // no
  () => db.transaction(named), // no
  () => db.transaction(async (tx) => tx.execute("SELECT 1")),
  () => db.transaction(async (tx) => passed(tx)),
  () => db.transaction(async (tx) => getTileToggles("mock", tx)),
  () => db.transaction(async () => void direct()),
];
