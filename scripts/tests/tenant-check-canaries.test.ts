// Presence controls of the two rendered leak checks (VP rule: a test that
// asserts an ABSENCE first proves its sensor sees a PRESENCE).
// scripts/check-tenant-bundle.mjs and scripts/check-tenant-words.mjs each run
// a canary through their OWN fetch + match path before the real scan; this
// suite proves the canary is seen, that a blinded sensor or a missing word
// makes it fail, and that a run which scanned nothing is a FAIL. No app: local
// throwaway servers on 127.0.0.1 (OS-assigned ports), mock values only.
// Run with:  npx tsx scripts/tests/tenant-check-canaries.test.ts

import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import * as bundle from "../check-tenant-bundle.mjs";
import * as words from "../check-tenant-words.mjs";
import { hits, SUPPLIERS } from "../tenant-bundle-match.mjs";

const blind = () => new Map();

// tsx runs these files as CommonJS: no top-level await.
async function main() {
  // ── bundle check ──────────────────────────────────────────────────────────
  {
    const c = await bundle.runCanary();
    const all = { seen: true, htmlSeen: true, chunkSeen: true, payloadSeen: true, rscSeen: true };
    assert.deepEqual(c, all, "bundle canary: the four planted words seen");
    // The planted words are real entries of the matcher's supplier list.
    for (const w of Object.values(bundle.CANARY_WORDS)) assert.ok((SUPPLIERS as string[]).includes(w), w);

    assert.equal((await bundle.runCanary({ match: blind })).seen, false, "bundle canary: blinded matcher fails");
    const plain = { html: "plain", chunk: "plain", payload: "plain", rsc: "plain" };
    const noWords = await bundle.runCanary({ words: plain });
    assert.deepEqual(noWords, { seen: false, htmlSeen: false, chunkSeen: false, payloadSeen: false, rscSeen: false }, "bundle canary: nothing planted fails");
    // Each place on its own: a sensor that only reads the HTML misses the chunk.
    const htmlOnly = await bundle.runCanary({ words: { ...plain, html: bundle.CANARY_WORDS.html } });
    assert.deepEqual(htmlOnly, { seen: false, htmlSeen: true, chunkSeen: false, payloadSeen: false, rscSeen: false });
    // The inline payload (issue #666): its word is planted escaped, so a matcher
    // that does not DECODE the push strings misses it (and the raw page never spells it).
    assert.equal(bundle.escapedSpelling("deepgram"), "d\\u0065epgram");
    const undecoded = (t: string) => hits(t.replaceAll("__next_f", "__undecoded_f"));
    assert.deepEqual(await bundle.runCanary({ match: undecoded }), { ...all, seen: false, payloadSeen: false }, "bundle canary: a non-decoding sensor fails");
    // The fetched RSC payload: a blind RSC matcher, or nothing planted there, fails.
    assert.deepEqual(await bundle.runCanary({ matchRsc: blind }), { ...all, seen: false, rscSeen: false }, "bundle canary: a blind RSC sensor fails");
    assert.deepEqual(await bundle.runCanary({ words: { ...bundle.CANARY_WORDS, rsc: "plain" } }), { ...all, seen: false, rscSeen: false });
  }

  // ── words check ───────────────────────────────────────────────────────────
  {
    const c = await words.runCanary();
    assert.deepEqual(c, { seen: true, tenantSeen: true, publicSeen: true }, "words canary: both planted words seen");
    assert.equal((await words.runCanary({ match: blind })).seen, false, "words canary: blinded matcher fails");
    const noWords = await words.runCanary({ words: { tenant: "plain", public: "plain" } });
    assert.deepEqual(noWords, { seen: false, tenantSeen: false, publicSeen: false }, "words canary: nothing planted fails");
    // Each rule set on its own: the tenant word is not a public rule and back.
    const swapped = await words.runCanary({ words: { tenant: words.CANARY_WORDS.public, public: words.CANARY_WORDS.tenant } });
    assert.deepEqual(swapped, { seen: false, tenantSeen: false, publicSeen: false }, "words canary: each word belongs to its own rule set");
  }

  // ── main(): exit code + last line ─────────────────────────────────────────
  async function run(main: (argv: string[], o?: object) => Promise<number>, argv: string[], opts?: object) {
    const lines: string[] = [];
    const log = console.log;
    const err = console.error;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    console.error = console.log;
    try {
      const code = await main(argv, opts);
      return { code, last: lines.at(-1) ?? "", lines };
    } finally {
      console.log = log;
      console.error = err;
    }
  }
  const missed = async () => ({ seen: false, htmlSeen: false, chunkSeen: false, tenantSeen: false, publicSeen: false });

  for (const [name, m] of [["bundle", bundle.main], ["words", words.main]] as const) {
    const ok = await run(m, ["--canary-only"]);
    assert.equal(ok.code, 0, `${name}: --canary-only passes`);
    assert.match(ok.lines[0], name === "bundle" ? /SEEN.*SEEN.*SEEN.*SEEN/ : /SEEN.*SEEN/, `${name}: canary line`);
    assert.match(ok.last, /^PASS: canary seen/, `${name}: last line`);
    // The canary is not seen: FAIL before any page, even with --canary-only.
    for (const argv of [["--canary-only"], ["http://127.0.0.1:1", "tenant@example.test", "mock"]]) {
      const r = await run(m, argv, { canary: missed });
      assert.equal(r.code, 1, `${name}: missed canary exits 1`);
      assert.match(r.last, /^FAIL: the canary words were not reported/, `${name}: missed canary line`);
    }
  }

  // A mock app: sign-in sets a session cookie; `pages` (path -> HTML) are 200,
  // every other path 404; `/_next/static/...` serves a clean chunk. A page
  // asked with `RSC: 1` answers like Next: a 307 to `?_rsc=…`, then a clean
  // text/x-component payload (`rsc`: what it answers instead, per path).
  async function mockApp(pages: Record<string, string>, rsc: Record<string, { type: string; body: string }> = {}) {
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? "";
      if (url.endsWith("/csrf")) {
        res.writeHead(200, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ csrfToken: "mock-csrf" }));
      }
      if (url.includes("/callback/credentials")) {
        res.writeHead(200, { "set-cookie": "authjs.session-token=mock-session; Path=/" });
        return void res.end("{}");
      }
      if (url.startsWith("/_next/static/")) {
        res.writeHead(200, { "content-type": "application/javascript" });
        return void res.end("self.x=function(){return 1};");
      }
      const path = url.split("?")[0];
      if (pages[path] !== undefined && req.headers.rsc === "1") {
        if (!url.includes("_rsc=")) {
          res.writeHead(307, { location: `${path}?_rsc=mock` });
          return void res.end();
        }
        const r = rsc[path] ?? { type: "text/x-component", body: '0:["$","p",null,{"children":"Votre réceptionniste"}]\n' };
        res.writeHead(200, { "content-type": r.type });
        return void res.end(r.body);
      }
      if (pages[url] !== undefined) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return void res.end(pages[url]);
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const a = server.address();
    const base = `http://127.0.0.1:${a && typeof a === "object" ? a.port : 0}`;
    return {
      base,
      close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
    };
  }
  const args = (base: string) => [base, "tenant@example.test", "mock-password"];
  const copy = "Votre réceptionniste répond à vos appels, prend les rendez-vous et vous envoie un résumé. ".repeat(4);

  // Bundle: no page reachable → FAIL with the counts; one page + one chunk → PASS with the counts.
  {
    const empty = await mockApp({});
    const r = await run(bundle.main, args(empty.base));
    await empty.close();
    assert.equal(r.code, 1);
    assert.equal(r.last, "FAIL: nothing to prove on (canary seen; 0 pages, 0 RSC payloads, 0 chunks scanned)");

    const noChunk = await mockApp({ "/fr/dashboard": `<html><body>${copy}</body></html>` });
    const n = await run(bundle.main, args(noChunk.base));
    await noChunk.close();
    assert.equal(n.code, 1, "pages but no chunk loaded: nothing proven on the chunks");
    assert.equal(n.last, "FAIL: nothing to prove on (canary seen; 1 pages, 1 RSC payloads, 0 chunks scanned)");

    const one = await mockApp({ "/fr/dashboard": `<html><body>${copy}<script src="/_next/static/chunks/a.js"></script></body></html>` });
    const p = await run(bundle.main, args(one.base));
    await one.close();
    assert.equal(p.code, 0);
    assert.equal(p.last, "PASS: 0 matches in tenant HTML, payloads and loaded chunks (canary seen; 1 pages, 1 RSC payloads, 1 chunks scanned)");

    // The fetched payload carries a supplier word → FAIL; an HTML answer to the RSC request → FAIL (read nothing).
    const html = `<html><body>${copy}<script src="/_next/static/chunks/a.js"></script></body></html>`;
    for (const [label, r] of [
      ["a supplier word in the RSC payload", { type: "text/x-component", body: '0:{"engine":"twilio"}\n' }],
      ["an HTML answer to the RSC request", { type: "text/html", body: html }],
    ] as const) {
      const app = await mockApp({ "/fr/dashboard": html }, { "/fr/dashboard": r });
      const f = await run(bundle.main, args(app.base));
      await app.close();
      assert.equal(f.code, 1, label);
      assert.match(f.last, /^FAIL: supplier or tool names reach a tenant page/, label);
      assert.ok(f.lines.some((l) => l.includes("/fr/dashboard RSC")), `${label}: named`);
    }
    // A supplier word only in the page's ESCAPED inline payload → FAIL.
    const inline = await mockApp({ "/fr/dashboard": `${html}<script>self.__next_f.push([1,"5:{\\"w\\":\\"${bundle.escapedSpelling("twilio")}\\"}"])</script>` });
    const i = await run(bundle.main, args(inline.base));
    await inline.close();
    assert.equal(i.code, 1, "an escaped word in the inline payload");
    assert.ok(i.lines.some((l) => l.includes('"payload twilio"')), i.lines.join("\n"));
  }

  // Words: one public + one tenant page → PASS with the counts; no tenant page → FAIL.
  {
    const page = `<html><body><main>${copy}</main></body></html>`;
    const both = await mockApp({ "/fr": page, "/fr/dashboard": page });
    const r = await run(words.main, args(both.base));
    await both.close();
    assert.equal(r.code, 0, r.lines.join("\n"));
    assert.equal(
      r.last,
      "PASS: 0 internal words on 1 tenant pages and 1 public pages (canary seen; 2 pages scanned: 1 tenant, 1 public; visible text only, no chunks)",
    );

    const publicOnly = await mockApp({ "/fr": page });
    const f = await run(words.main, args(publicOnly.base));
    await publicOnly.close();
    assert.equal(f.code, 1);
    assert.match(f.last, /^FAIL: no tenant page was reachable \(canary seen; 1 pages scanned: 0 tenant, 1 public/);
  }

  console.log("tenant-check-canaries: OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
