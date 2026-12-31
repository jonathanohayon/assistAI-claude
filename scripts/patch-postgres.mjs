// The database driver (postgres 3.4.9) with eight small changes, made in
// node_modules before `next build`, which copies the driver into the site, and
// after CI's `npm ci`:
//   1. a connection starts clean each time it opens, and what waited on it gets
//      its error when it closes, however it closes;
//   2. a statement given while it is closed gets its error at once;
//   3. a transaction ends with its connection;
//   4. so do its waiting statements;
//   5. `onclose` also receives whether the site closed it or not;
//   6. `renewed`: the site's log says at start that the changes are there;
//   7. a statement joins the queue once it is ready to be sent; one that is
//      refused before that is not in it;
//   8. `watch`: receives each new socket and what its connection is doing; an
//      encrypted connection's socket is the `over` of the first one
//      (lib/db/older-connections.ts).
// It starts from the original driver, or from the one changed before (1 to 7).
// Every line is checked: another version, or a line that differs, stops the
// build. `--built`, after `next build`, checks that the built site holds the
// changed driver and no other. Remove this file with the move to a driver that
// has these changes. Tests: scripts/tests/patch-postgres.test.ts,
// scripts/db-connections-db.sh, scripts/db-query-queue-db.sh.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = "3.4.9";
/** Raise the number with each set of changes: `--built` looks for it, the site's log shows it. */
export const REVISION = "connections-renewed-6";

/** The set of changes before this one: a driver that holds it receives what is new only. */
export const BEFORE = "connections-renewed-4";
/** What is new since BEFORE. */
export const NEW = {
  "connection.js": [
    [
      "        : new net.Socket()\n",
      "        : new net.Socket()\n      options.watch && options.watch(x, () => terminated ? 'ended' : query || sent.length ? 'waits' : '')\n",
    ],
    ["    socket = tls.connect(options)\n", "    socket = socket.over = tls.connect(options)\n"],
  ],
  "index.js": [["    socket          : o.socket,\n", "    socket          : o.socket,\n    watch           : o.watch,\n"]],
};

const CHANGES = {
  "connection.js": [
    ...NEW["connection.js"],
    ["    , final = null\n\n  const connection = {\n", `    , final = null\n    , opened = false\n\n  const connection = {\n    revision: '${REVISION}',\n`],
    ["    connectTimer.cancel()\n\n    if (initial) {", "    connectTimer.cancel()\n    opened = true\n\n    if (initial) {"],
    [
      "    incomings = null\n    clearImmediate(nextWriteTimer)\n    socket.removeListener('data', data)",
      "    incomings = null\n    clearImmediate(nextWriteTimer)\n    nextWriteTimer = chunk = null\n    socket.removeListener('data', data)",
    ],
    [
      "      return queryError(q, Errors.connection('CONNECTION_DESTROYED', options))\n\n    if (stream)",
      "      return queryError(q, Errors.connection('CONNECTION_DESTROYED', options))\n\n    if (!socket)\n      return (queryError(q, Errors.connection('CONNECTION_NOT_OPEN', options)), true)\n\n    if (stream)",
    ],
    [
      "    if (initial)\n      return reconnect()\n\n    !hadError && (query || sent.length) && error(Errors.connection('CONNECTION_CLOSED', options, socket))\n",
      "    if (initial && options.host.length > 1)\n      return reconnect()\n\n    ;(query || initial || sent.length) && error(Errors.connection('CONNECTION_CLOSED', options, socket))\n    query = results = errorResponse = null\n    rows = 0\n",
    ],
    [
      "    onclose(connection, Errors.connection('CONNECTION_CLOSED', options, socket))",
      "    const unexpected = opened && !terminated\n    opened = false\n    onclose(connection, Errors.connection('CONNECTION_CLOSED', options, socket), unexpected)",
    ],
    [
      "    try {\n      q.state = backend\n      query\n        ? sent.push(q)\n        : (query = q, query.active = true)\n\n      build(q)\n      return write(toBuffer(q))\n",
      `    let message
    try {
      build(q)
      message = toBuffer(q)
    } catch (error) {
      query
        ? queryError(q, error)
        : (query = q, query.active = true, write(Sync), errored(error))
      return true
    }

    try {
      q.state = backend
      query
        ? sent.push(q)
        : (query = q, query.active = true)

      return write(message)
`,
    ],
  ],
  "index.js": [
    ...NEW["index.js"],
    ["      , connection\n      , prepare = null", "      , connection\n      , lost = false\n      , prepare = null"],
    [
      "        new Promise((_, reject) => connection.onclose = reject)",
      "        new Promise((_, reject) => connection.onclose = e => {\n          lost = true\n          reject(e)\n          while (queries.length)\n            queries.shift().reject(e)\n        })",
    ],
    [
      "        q.catch(e => uncaughtError || (uncaughtError = e))\n        c.queue === full",
      "        q.catch(e => uncaughtError || (uncaughtError = e))\n        if (lost)\n          return q.reject(Errors.connection('CONNECTION_RENEWED', options))\n        c.queue === full",
    ],
    ["Object.assign(Postgres, {\n", `Object.assign(Postgres, {\n  renewed: '${REVISION}',\n`],
    ["  function onclose(c, e) {", "  function onclose(c, e, unexpected) {"],
    ["    options.onclose && options.onclose(c.id)", "    options.onclose && options.onclose(c.id, unexpected)"],
  ],
};

/** The text with every change made; the same text when they all are already. */
export function patched(text, changes, name) {
  const count = (s) => text.split(s).length - 1;
  if (changes.every(([, to]) => count(to) === 1)) return text;
  for (const [from, to] of changes) {
    if (count(from) !== 1) throw new Error(`patch-postgres: ${name} is not the expected text (an earlier set of changes? \`npm ci\` brings the original back)`);
    text = text.replace(from, () => to);
  }
  return text;
}

export function patchPostgres(root) {
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (version !== VERSION) throw new Error(`patch-postgres: made for ${VERSION}, found ${version}`);
  const writes = [];
  for (const dir of ["src", "cjs/src"])
    for (const [file, changes] of Object.entries(CHANGES)) {
      const path = join(root, dir, file);
      const before = readFileSync(path, "utf8");
      const after = patched(before, before.includes(BEFORE) ? [[BEFORE, REVISION], ...NEW[file]] : changes, `${dir}/${file}`);
      if (after !== before) writes.push([path, after]);
    }
  for (const [path, text] of writes) writeFileSync(path, text); // all or none
}

/** Throws unless every built file that holds the driver holds the changed one. Returns how many do. */
export function checkBuilt(dir) {
  const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.(js|mjs|cjs)$/.test(f)) : [];
  let found = 0;
  for (const f of files) {
    const text = readFileSync(join(dir, f), "utf8");
    if (!text.includes("CONNECT_TIMEOUT") || !text.includes("CONNECTION_DESTROYED")) continue;
    // Once in each of the driver's two files.
    if (text.split(REVISION).length - 1 < 2) throw new Error(`patch-postgres: ${f} holds the driver without its changes`);
    found++;
  }
  if (found === 0) throw new Error("patch-postgres: the driver is not in the built site");
  return found;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] === self) {
  const root = join(dirname(self), "..");
  if (process.argv[2] === "--built") console.log(`postgres ${VERSION}, ${REVISION}: changed driver in ${checkBuilt(join(root, ".next", "server"))} built file(s)`);
  else {
    patchPostgres(process.argv[2] ?? join(root, "node_modules", "postgres"));
    console.log(`postgres ${VERSION}, ${REVISION}: changes in place`);
  }
}
