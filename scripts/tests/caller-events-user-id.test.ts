// Static half of the caller-event guard (behavioural half:
// scripts/tests/caller-events-user-id-route.test.ts; runtime half: lib/logger.ts
// accountlessViolation).
//
// Why: a row of `events` with user_id NULL is reached by neither scrub (#706
// at the account's deletion: no account; #708 orphan scrub: created after its
// cutoff). Routes logged CALLER data (names, phone hash / last 4, e-mail hash)
// on such rows (sheets/contact, sheets/call-log, calendar/book).
//
// Over every EVENT OBJECT in app/** and lib/** (an object literal holding
// `source:` and `event:` at its top level: what logEvent, deps.log,
// fx.logEvent receive; helpers/caller-event-scan.ts):
//   R1 caller rule : the object references a caller field (name, callerName,
//                    phone*, fromNumber, email*, … or a hash / last-4 helper's
//                    output: phoneFields / callerFields / emailFields / piiHash /
//                    last4 / a `…Hash:` / `…Last4:` key) → it passes a top-level
//                    `userId` UNCONDITIONALLY. A listed account-less name
//                    (ACCOUNTLESS_EVENTS, lib/event-classes.ts, each with its
//                    reason) may be written without one only when it carries
//                    NO caller-derived value at all (no raw value, no hash, no
//                    last 4): such a row is reached by no scrub.
//   R2 class rule  : a "tenant"-class literal name (lib/event-classes.ts) with no
//                    `userId` → listed in ACCOUNTLESS_EVENTS.
//   R3 dynamic     : a name the scan cannot read (a variable, a member) with no
//                    `userId` → a reviewed site below, with its reason.
// Plus: no stale ACCOUNTLESS_EVENTS entry (each is classified and written
// somewhere without a userId), presence controls on planted sources, and a
// proof the scan read the real tree.
// Run with:  npx tsx scripts/tests/caller-events-user-id.test.ts

import assert from "node:assert/strict";

import { ACCOUNTLESS_EVENTS, EVENT_FAMILIES, eventClass, isClassifiedEventName } from "../../lib/event-classes";
import { eventObjects, type Finding } from "./helpers/caller-event-scan";
import { assertScanRead, scanSources } from "./helpers/source-scan";

/** Event objects whose name is not readable statically AND carry no userId: reviewed, with the reason. */
const REVIEWED_DYNAMIC: Record<string, string> = {
  "app/api/debug/latest-call/route.ts|e.event": "not a write: the admin debug route maps rows it READ from events into its JSON answer",
};

/** The names an event expression can take (literals, a ternary of literals, familyEvent(...)); [] when not readable. */
function namesOf(expr: string): string[] {
  const fam = /^familyEvent\(\s*"([a-z_]+)"/.exec(expr);
  if (fam) return ((EVENT_FAMILIES as Record<string, readonly string[]>)[fam[1]] ?? []).map((m) => `${fam[1]}_${m}`);
  const e = expr.trim();
  const single = /^(["'])([a-z0-9_]+)\1$/.exec(e);
  if (single) return [single[2]];
  // A ternary of two literals (its condition may hold any code).
  const tern = /\?\s*(["'])([a-z0-9_]+)\1\s*:\s*(["'])([a-z0-9_]+)\3$/.exec(e);
  return tern ? [tern[2], tern[4]] : [];
}

const listed = (n: string) => Object.prototype.hasOwnProperty.call(ACCOUNTLESS_EVENTS, n);

/** The rule violations of a file's event objects. */
function problems(objs: Finding[]): string[] {
  const out: string[] = [];
  for (const o of objs) {
    const names = namesOf(o.event);
    const at = `${o.file}:${o.line} ${o.event}`;
    // A conditional userId (a spread) leaves some paths account-less: a
    // listed name there still carries no caller-derived value.
    if (o.userIdConditional && o.refs.length > 0 && names.some(listed)) out.push(`${at}: an account-less path carries caller-derived values (${o.refs.join(", ")})`);
    if (o.userId) continue;
    if (names.length === 0) {
      if (!REVIEWED_DYNAMIC[`${o.file}|${o.event}`]) out.push(`${at}: a name the scan cannot read, no userId, not reviewed`);
      continue;
    }
    const unlisted = names.filter((n) => !listed(n));
    if (o.refs.length > 0) {
      if (unlisted.length > 0) out.push(`${at}: caller data (${o.refs.join(", ")}) with no userId`);
      else out.push(`${at}: an account-less event holds caller-derived values (${o.refs.join(", ")})`);
    }
    const tenantUnlisted = unlisted.filter((n) => eventClass(n) === "tenant");
    if (tenantUnlisted.length > 0) out.push(`${at}: tenant-class ${tenantUnlisted.join(", ")} with no userId`);
  }
  return out;
}

// ── Presence controls (planted sources) ───────────────────────────────────
{
  const run = (src: string) => problems(eventObjects("planted.ts", src));
  // A name with no userId: flagged by the caller rule (and the class rule: book_conflict is "tenant").
  const noUser = 'await logEvent({ source: "sheets", event: "client_added", message: `Client : ${name}`, metadata: { name } });';
  const got = run(noUser);
  assert.equal(got.length, 2, `planted name, no userId → caller + class rule: ${JSON.stringify(got)}`);
  assert.match(got[0], /caller data \(name, name\) with no userId/);
  // The same with userId: passes (key, shorthand, conditional spread).
  assert.deepEqual(run(noUser.replace("message:", "userId: caller.userId, message:")), [], "with userId: passes");
  assert.deepEqual(run(noUser.replace("message:", "userId, message:")), [], "shorthand userId: passes");
  assert.deepEqual(run(noUser.replace("message:", '...(caller.mode === "tenant" ? { userId: caller.userId } : {}), message:')), [], "spread userId: passes");
  // A userId INSIDE metadata is not the row's account.
  assert.equal(run('logEvent({ source: "sheets", event: "client_added", message: "m", metadata: { userId: u, name } });').length, 2, "userId in metadata does not count");
  // Hash helpers' outputs are caller data too.
  assert.equal(run('logEvent({ source: "sheets", event: "call_log_failed", message: "m", metadata: { ...callerFields(n) } });').length, 2, "callerFields output counts");
  assert.equal(run('logEvent({ source: "agent", event: "some_admin_thing_x", message: "m", metadata: { fromLast4: x } });').length, 1, "a hand-written …Last4 key counts (unclassified name: caller rule only)");
  // Comments and string TEXT are not references.
  assert.deepEqual(run('logEvent({ source: "sheets", event: "contact_misconfigured", userId: u, message: "name phone email" /* name */ });'), [], "words in strings / comments are not references");
  // An allow-listed (account-less) name: passes with NO caller-derived value…
  assert.ok(listed("login_failed"));
  assert.deepEqual(run('deps.log({ source: "auth", event: "login_failed", message: "Login refusé", level: "warn" });'), [], "listed name, no personal field: passes");
  // …but not with a hash (the dropped emailHash, planted back)…
  const hashed = run('deps.log({ source: "auth", event: "login_failed", message: "Login refusé", metadata: emailFields(email) });');
  assert.deepEqual(hashed, ['planted.ts:1 "login_failed": an account-less event holds caller-derived values (emailFields())'], "listed name with a hash → red");
  // …nor a raw value…
  assert.equal(run('deps.log({ source: "auth", event: "login_failed", message: `Login refusé ${email}` });').length, 1, "listed name with a raw value → red");
  // …nor on the account-less path of a conditional userId.
  assert.equal(run('deps.log({ source: "auth", event: "login_rate_limited", message: "m", ...(user ? { userId: user.id } : {}), metadata: emailFields(email) });').length, 1, "conditional userId + hash → red");
  assert.deepEqual(run('deps.log({ source: "auth", event: "login_rate_limited", message: "m", ...(user ? { userId: user.id } : {}) });'), [], "conditional userId, nothing personal: passes");
  // The class rule alone: a tenant name with no caller data and no userId.
  assert.deepEqual(run('logEvent({ source: "calendar", event: "cancel_failed", message: "m", metadata: { eventId } });'), ['planted.ts:1 "cancel_failed": tenant-class cancel_failed with no userId']);
  // A ternary of names: each branch checked.
  assert.deepEqual(run('logEvent({ source: "sheets", event: r.action === "inserted" ? "client_added" : "client_updated", message: "m" });'), ['planted.ts:1 r.action === "inserted" ? "client_added" : "client_updated": tenant-class client_added, client_updated with no userId']);
  // The tenant's own line (toNumber) is not caller data; an admin name needs no account.
  assert.deepEqual(run('logEvent({ source: "tenant", event: "unknown_dialed_number", message: "m", metadata: { toNumber: phone } });'), []);
  // An unreadable name with no userId is red unless reviewed.
  assert.equal(run("logEvent({ source: s, event: someName, message: m });").length, 1);
}

// ── The real tree ─────────────────────────────────────────────────────────
const scan = scanSources(["app", "lib", "auth.ts"], { ext: /\.tsx?$/ });
assertScanRead(scan, "caller-events-user-id", {
  minFiles: 300,
  sentinels: ["app/api/sheets/contact/route.ts", "app/api/sheets/call-log/route.ts", "app/api/calendar/book/route.ts", "lib/auth/credentials-authorize.ts"],
});
const all: Finding[] = [];
for (const [file, src] of scan.text) all.push(...eventObjects(file, src));
assert.ok(all.length >= 230, `the scan saw the event objects (${all.length})`);
const callerSites = all.filter((o) => o.refs.length > 0);
assert.ok(callerSites.length >= 20, `the scan saw the caller-data sites (${callerSites.length})`);
// The leak's own sites are seen (sentinels), each now with its userId.
for (const [file, ev] of [
  ["app/api/sheets/contact/route.ts", 'result.action === "inserted" ? "client_added" : "client_updated"'],
  ["app/api/sheets/contact/route.ts", '"contact_failed"'],
  ["app/api/sheets/call-log/route.ts", '"call_log_added"'],
  ["app/api/sheets/call-log/route.ts", '"call_log_failed"'],
  ["app/api/calendar/book/route.ts", '"book_past"'],
  ["app/api/calendar/book/route.ts", '"book_conflict"'],
  ["app/api/calendar/book/route.ts", '"book_conflict_check_failed"'],
  ["app/api/calendar/book/route.ts", '"book_failed"'],
] as const) {
  const site = callerSites.find((o) => o.file === file && o.event === ev);
  assert.ok(site, `sentinel caller site seen: ${file} ${ev}`);
  assert.ok(site.userId, `sentinel caller site passes userId: ${file} ${ev}`);
}

const report = problems(all);
assert.deepEqual(report, [], `caller / tenant events with no account:\n${report.join("\n")}`);

// Sites whose `userId` is a VALUE that can be null at runtime (the scan sees a userId key and cannot
// know): listed with the reason, so an ACCOUNTLESS_EVENTS entry written only there is not « stale ».
// Key: `<file>|<event>`. Each key must match a real scanned site (else it is stale too).
const RUNTIME_NULLABLE_USER_ID: Readonly<Record<string, string>> = {
  "lib/connectors/number-claims.ts|connector_number_released":
    "userId: owner.userId, where claimEventUserId returns null once the claim's account is deleted (the claim outlives it)",
};
const runtimeNullable = (o: (typeof all)[number], name: string) => Object.prototype.hasOwnProperty.call(RUNTIME_NULLABLE_USER_ID, `${o.file}|${name}`);
for (const k of Object.keys(RUNTIME_NULLABLE_USER_ID)) {
  const [file, name] = k.split("|");
  assert.ok(all.some((o) => o.file === file && namesOf(o.event).includes(name)), `stale RUNTIME_NULLABLE_USER_ID entry: ${k}`);
  assert.ok(RUNTIME_NULLABLE_USER_ID[k].trim().length >= 20, `RUNTIME_NULLABLE_USER_ID ${k}: has its written reason`);
}
// No stale list entries.
for (const name of Object.keys(ACCOUNTLESS_EVENTS)) {
  assert.ok(isClassifiedEventName(name), `ACCOUNTLESS_EVENTS.${name}: a classified name`);
  assert.ok(ACCOUNTLESS_EVENTS[name].trim().length >= 20, `ACCOUNTLESS_EVENTS.${name}: has its written reason`);
  assert.ok(
    all.some((o) => (!o.userId || o.userIdConditional || runtimeNullable(o, name)) && namesOf(o.event).includes(name)),
    `ACCOUNTLESS_EVENTS.${name}: stale (no site writes it without a userId)`,
  );
}
const seenDynamic = new Set(all.filter((o) => !o.userId && namesOf(o.event).length === 0).map((o) => `${o.file}|${o.event}`));
for (const k of Object.keys(REVIEWED_DYNAMIC)) assert.ok(seenDynamic.has(k), `stale reviewed dynamic site: ${k}`);

console.log(`ok: ${all.length} event objects scanned, ${callerSites.length} carry caller data; every one passes userId; a listed account-less name carries none; every tenant-class name has its account`);
