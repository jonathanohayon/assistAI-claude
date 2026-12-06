// Admin users table: removing a number (app/admin/admin-table.tsx NumbersCell
// → lib/admin/remove-number.ts). A failed DELETE is never silent: a 409
// number_claimed_by_agent shows the API's message and keeps the row; any
// other failure shows one calm generic line; a 200 removes the row.
// Mock data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { REMOVE_NUMBER_GENERIC, removeAdminNumber, type AdminNumberRow } from "../../lib/admin/remove-number";

const ROOT = path.resolve(__dirname, "../..");

const ROWS: AdminNumberRow[] = [
  { id: "num-a", phoneNumber: "+33100000001", label: "mock A" },
  { id: "num-b", phoneNumber: "+33100000002", label: "" },
];
const CLAIMED_MESSAGE = "Ce numéro a été acheté pour un agent : supprimez l'agent pour libérer le numéro chez l'opérateur.";

function reply(status: number, body: unknown) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetchImpl = async (url: string, init: { method: "DELETE" }) => {
    calls.push({ url, method: init.method });
    return { ok: status >= 200 && status < 300, json: async () => body };
  };
  return { fetchImpl, calls };
}

async function main() {
  {
    const { fetchImpl, calls } = reply(409, { error: "number_claimed_by_agent", message: CLAIMED_MESSAGE });
    const r = await removeAdminNumber(fetchImpl, "num-a", ROWS);
    assert.deepEqual(calls, [{ url: "/api/admin/numbers?id=num-a", method: "DELETE" }]);
    assert.equal(r.notice, CLAIMED_MESSAGE, "409: the API's own message is shown");
    assert.deepEqual(r.numbers, ROWS, "409: the row is kept");
  }
  {
    const { fetchImpl } = reply(200, { ok: true });
    const r = await removeAdminNumber(fetchImpl, "num-a", ROWS);
    assert.deepEqual(r.numbers.map((n) => n.id), ["num-b"], "200: the row is removed");
    assert.equal(r.notice, null, "200: no notice");
  }
  {
    const { fetchImpl } = reply(500, { error: "boom" });
    const r = await removeAdminNumber(fetchImpl, "num-a", ROWS);
    assert.equal(r.notice, REMOVE_NUMBER_GENERIC, "500: the generic line");
    assert.deepEqual(r.numbers, ROWS, "500: the row is kept");
  }
  {
    // A body that is not JSON, and a network failure: the generic line too.
    const notJson = async () => ({ ok: false, json: async () => { throw new Error("mock: not json"); } });
    assert.equal((await removeAdminNumber(notJson, "num-a", ROWS)).notice, REMOVE_NUMBER_GENERIC);
    const offline = async () => { throw new Error("mock: offline"); };
    const r = await removeAdminNumber(offline, "num-a", ROWS);
    assert.equal(r.notice, REMOVE_NUMBER_GENERIC);
    assert.deepEqual(r.numbers, ROWS);
  }
  {
    // The table wires the helper and renders its notice (outside the add
    // form, so a vox row without the form still shows it).
    const src = readFileSync(path.join(ROOT, "app/admin/admin-table.tsx"), "utf8");
    assert.match(src, /removeAdminNumber\(fetch, id, numbers\)/);
    assert.match(src, /setRemoveNotice\(result\.notice\)/);
    assert.match(src, /\{removeNotice && \(/);
    assert.ok(src.indexOf("{removeNotice && (") < src.indexOf('site !== "reception" ?'), "the notice sits before the site switch");
  }
  console.log("admin-number-remove: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
