// The one database connection of the check before a call and of what it
// writes, beside the site's own (lib/db). SERVER-ONLY.
//
// Opened by the first check that needs it, closed after a few idle seconds.
// Its users go one at a time, each in one transaction. It is kept only while
// the database answers: after anything else, CHECK_MS included, it is closed
// and the next user opens another.

import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { db as site } from "@/lib/db";
import * as schema from "@/lib/db/schema";

import { CHECK_MS, limitWaits, OPEN_MS, WAIT_MS, within } from "./check-limits";

/** In seconds. */
const IDLE_S = 5;

function open() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, {
    max: 1,
    prepare: false,
    // No list types on this connection: a list goes one value at a time.
    fetch_types: false,
    idle_timeout: IDLE_S,
    connect_timeout: OPEN_MS / 1000,
    onclose: () => drop(own),
  });
  const own = { db: drizzle(client, { schema }), close: () => void client.end({ timeout: 0 }).catch(() => {}) };
  return own;
}

type Own = ReturnType<typeof open>;
export type Tx = Parameters<Parameters<Own["db"]["transaction"]>[0]>[0];

let current: Own | null = null;
/** Settled once everyone who asked before is done. */
let before: Promise<void> = Promise.resolve();

function drop(own: Own) {
  if (current === own) current = null;
}

/** Nothing was tried: the connection was not free within the time given ("busy"), or could not be opened ("closed"). */
export class Unreached extends Error {
  constructor(readonly why: "busy" | "closed") {
    super(why);
  }
}
/** What `work` throws to undo its transaction. */
export class Undo extends Error {}

/** The database did its part: it refused a statement, or undid what it was asked to. */
function answered(e: unknown): boolean {
  if (e instanceof Undo) return true;
  for (let x = e; x instanceof Error; x = x.cause) if ((x as { severity?: string }).severity === "ERROR") return true;
  return false;
}

async function ready(): Promise<Own> {
  if (current) return current;
  const own = open();
  try {
    await within(OPEN_MS, () => own.db.execute(sql`SELECT 1`));
  } catch {
    own.close();
    throw new Unreached("closed");
  }
  return (current = own);
}

/** Runs `work` in a transaction. Its time starts once the connection is open and its own. */
export async function onOwnConnection<T>(work: (tx: Tx, inTime: () => void) => Promise<T>, wait = WAIT_MS): Promise<T> {
  const place = before;
  let done = () => {};
  before = new Promise((resolve) => (done = resolve));
  try {
    await within(wait, () => place);
  } catch {
    // Those who come next still wait for the one before.
    void place.then(done);
    throw new Unreached("busy");
  }
  try {
    const own = await ready();
    try {
      return await within(CHECK_MS, (inTime) =>
        own.db.transaction(async (tx) => {
          await limitWaits(tx);
          const result = await work(tx, inTime);
          // Only the commit can still end late.
          inTime();
          return result;
        }),
      );
    } catch (e) {
      if (!answered(e)) {
        drop(own);
        own.close();
      }
      throw e;
    }
  } finally {
    done();
  }
}

/**
 * Writes that must be made even without our connection, each a single
 * statement: once it fails them, or without it (`ours` false), they go by the
 * site's.
 */
export function writer(ours = true) {
  return async <T>(statement: (on: Pick<typeof site, "execute" | "delete" | "update" | "select">) => Promise<T>): Promise<T> => {
    try {
      if (ours) return await onOwnConnection(statement, 1_000);
    } catch (e) {
      if (answered(e)) throw e;
      ours = false;
    }
    return statement(site);
  };
}
export type Write = ReturnType<typeof writer>;
