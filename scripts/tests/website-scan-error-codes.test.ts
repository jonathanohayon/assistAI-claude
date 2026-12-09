// The scan service sends CODES, never text: a failed website scan's stream
// `error` event is exactly `{ type: "error", code }` with a code from
// SCAN_ERROR_CODES, and a failed extraction agent's event carries no message.
// Behavioural: extractSheetDraft runs with an injected network (DNS lookup +
// fetch) forcing each failure (DNS, timeout, 403, 404, non-HTML, network,
// redirects, private address, invalid URL, unexpected exception) and an
// injected logger. The detail goes to the server log only. Mock data only.
// Run with:  npx tsx scripts/tests/website-scan-error-codes.test.ts

import assert from "node:assert/strict";

import { extractSheetDraft, type ScanEvent } from "../../lib/knowledge/learn";
import type { CrawlNet } from "../../lib/website-scan/crawl";
import { SCAN_ERROR_CODES, type ScanErrorCode } from "../../lib/website-scan/scan-error-codes";

function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => console.log(`  ok - ${name}`));
}

// No model key: the extraction agents fail without any network call.
delete process.env.REALTIME_API_KEY;
delete process.env.OPENAI_API_KEY;

const PUBLIC_IP = [{ address: "203.0.113.10" }]; // TEST-NET-3, never contacted
const SUPPLIER_WORDS = /jina|openai|gpt|realtime|xai|grok|twilio/i;
// Fragments of the old French free text (any of them on the wire = a leak).
const FRENCH_TEXT = /introuvable|invalide|autoris|redirection|impossible|manquante|supportés|erreur|échec/i;

type LogCall = { event: string; metadata?: Record<string, unknown> };

/** Fake network: `fetch` answers per URL; every reader (rendering service) call fails like the site. */
function net(opts: {
  lookup?: CrawlNet["lookup"];
  site: (url: string) => Promise<Response> | Response;
}): CrawlNet {
  return {
    lookup: opts.lookup ?? (async () => PUBLIC_IP),
    fetch: async (input) => {
      if (input.startsWith("https://r.jina.ai/")) return new Response("", { status: 403 });
      return opts.site(input);
    },
  };
}

async function run(url: string, n: CrawlNet) {
  const events: ScanEvent[] = [];
  const logs: LogCall[] = [];
  await extractSheetDraft(url, "user-mock-1", (e) => events.push(JSON.parse(JSON.stringify(e))), {
    net: n,
    log: async (ev) => {
      logs.push({ event: ev.event, metadata: ev.metadata });
    },
  });
  return { events, logs };
}

/** The stream as the browser reads it: one JSON line per event. Every wire check uses this. */
const wireOf = (events: ScanEvent[]) => events.map((e) => JSON.stringify(e)).join("\n");

// The provider-answer fragments that must never reach the wire (the 401 test).
const PROVIDER_FRAGMENTS = /sk-proj|MOCK|401|invalid_api_key/;
// An agent's message on the wire: its French text, or the old `error: "…"` field.
const AGENT_MESSAGE = /manquante|error"\s*:\s*"/i;

function abortError(): Error {
  const e = new Error("The operation was aborted.");
  e.name = "AbortError";
  return e;
}

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

const CASES: { name: string; url: string; net: CrawlNet; code: ScanErrorCode; detail: RegExp }[] = [
  {
    name: "DNS failure",
    url: "https://unknown-domain.example",
    net: net({
      lookup: async () => {
        throw new Error("getaddrinfo ENOTFOUND");
      },
      site: () => html("<p>never</p>"),
    }),
    code: "dns_not_found",
    detail: /Domaine introuvable/,
  },
  {
    name: "timeout on the home page",
    url: "https://slow.example",
    net: net({
      site: () => {
        throw abortError();
      },
    }),
    code: "timeout",
    detail: /timeout/,
  },
  {
    name: "403 on the home page",
    url: "https://blocked.example",
    net: net({ site: () => html("Forbidden", 403) }),
    code: "blocked_by_site",
    detail: /blocked_by_site/,
  },
  {
    name: "404 on the home page",
    url: "https://missing.example",
    net: net({ site: () => html("Not found", 404) }),
    code: "page_not_found",
    detail: /page_not_found/,
  },
  {
    name: "500 on the home page",
    url: "https://broken.example",
    net: net({ site: () => html("Oops", 500) }),
    code: "unreachable",
    detail: /unreachable/,
  },
  {
    name: "network failure",
    url: "https://offline.example",
    net: net({
      site: () => {
        throw new TypeError("fetch failed");
      },
    }),
    code: "unreachable",
    detail: /unreachable/,
  },
  {
    name: "a PDF instead of a page",
    url: "https://pdf.example",
    net: net({ site: () => new Response("%PDF", { status: 200, headers: { "content-type": "application/pdf" } }) }),
    code: "not_html",
    detail: /not_html/,
  },
  {
    name: "redirect loop",
    url: "https://loop.example",
    net: net({ site: (u) => new Response(null, { status: 302, headers: { location: u } }) }),
    code: "bad_redirect",
    detail: /Trop de redirections/,
  },
  {
    name: "redirect to a non-http scheme",
    url: "https://ftp-redirect.example",
    net: net({ site: () => new Response(null, { status: 301, headers: { location: "ftp://files.example/" } }) }),
    code: "bad_redirect",
    detail: /protocole non supporté/,
  },
  {
    name: "non-http scheme",
    url: "ftp://files.example",
    net: net({ site: () => html("<p>never</p>") }),
    code: "invalid_url",
    detail: /http\(s\)/,
  },
  {
    name: "malformed address",
    url: "https://exa mple .com",
    net: net({ site: () => html("<p>never</p>") }),
    code: "invalid_url",
    detail: /URL invalide/,
  },
  {
    name: "localhost",
    url: "http://localhost:3000",
    net: net({ site: () => html("<p>never</p>") }),
    code: "not_allowed",
    detail: /hôte local/,
  },
  {
    name: "a domain resolving to a private IP",
    url: "https://intranet.example",
    net: net({ lookup: async () => [{ address: "10.0.0.5" }], site: () => html("<p>never</p>") }),
    code: "not_allowed",
    detail: /résolution privée/,
  },
  {
    name: "an unexpected exception",
    url: "https://weird.example",
    net: net({
      site: () =>
        ({
          ok: true,
          status: 200,
          headers: {
            get() {
              throw new Error("unexpected header failure (secret detail)");
            },
          },
        }) as unknown as Response,
    }),
    code: "internal",
    detail: /secret detail/,
  },
];

async function main() {
  const emitted = new Set<ScanErrorCode>();

  for (const c of CASES) {
    await test(`${c.name} -> { type: "error", code: "${c.code}" }, detail only in the log`, async () => {
      const { events, logs } = await run(c.url, c.net);
      const errors = events.filter((e) => e.type === "error");
      assert.equal(errors.length, 1, JSON.stringify(events));
      assert.deepEqual(errors[0], { type: "error", code: c.code });
      assert.ok(!events.some((e) => e.type === "result"), "no result after a failure");
      emitted.add(c.code);

      const wire = wireOf(events);
      // The sensor sees what the server actually sent: the code is on the wire.
      assert.match(wire, new RegExp(`\\{"type":"error","code":"${c.code}"\\}`), wire);
      assert.doesNotMatch(wire, FRENCH_TEXT, "no server text on the wire");
      assert.doesNotMatch(wire, SUPPLIER_WORDS, "no supplier name on the wire");
      assert.doesNotMatch(wire, /message|detail/i, "no message / detail field on the wire");

      const failed = logs.find((l) => l.event === "website_scan_failed");
      assert.ok(failed, "the failure is logged server-side");
      assert.equal(failed.metadata?.code, c.code);
      assert.match(String(failed.metadata?.detail), c.detail);
    });
  }

  await test("every code the stream can emit is covered here, and each is in SCAN_ERROR_CODES", () => {
    // rate_limited is the route's HTTP 429 body, never a stream event.
    const streamCodes = SCAN_ERROR_CODES.filter((c) => c !== "rate_limited");
    assert.deepEqual([...emitted].sort(), [...streamCodes].sort());
  });

  await test("a failing extraction agent sends its status only, never its message", async () => {
    const { events, logs } = await run(
      "https://shop.example",
      net({ site: () => html(`<html><head><title>Mock shop</title></head><body>${"Mock text. ".repeat(200)}</body></html>`) }),
    );
    const agentErrors = events.filter((e) => e.type === "agent" && e.status === "error");
    assert.equal(agentErrors.length, 6, JSON.stringify(events));
    for (const e of agentErrors) assert.deepEqual(Object.keys(e).sort(), ["agent", "status", "type"]);
    const wire = wireOf(events);
    assert.match(wire, /"type":"agent","agent":"\w+","status":"error"/, "the agent errors are on the wire");
    assert.doesNotMatch(wire, SUPPLIER_WORDS, "no supplier name on the wire");
    assert.doesNotMatch(wire, AGENT_MESSAGE, "no agent message on the wire");
    const agentLogs = logs.filter((l) => l.event === "website_scan_agent_failed");
    assert.equal(agentLogs.length, 6, "each agent failure is logged server-side");
    assert.match(String(agentLogs[0].metadata?.detail), /manquante/);
    assert.ok(events.some((e) => e.type === "result"), "the scan still ends with a result");
  });

  // ── Presence controls: every absence check above can see a presence ──────
  await test("presence control (real path): planted text in a page title reaches the wire and every sensor fires", async () => {
    // The crawl's `done` event carries the page titles: a site whose title
    // holds the forbidden text puts it on the wire through extractSheetDraft,
    // the same `send` capture and the same wireOf as the checks above.
    const planted = "OpenAI scan: 401 invalid_api_key sk-proj-****MOCK — OPENAI_API_KEY manquante — Domaine introuvable — detail";
    const { events } = await run(
      "https://planted.example",
      net({ site: () => html(`<html><head><title>${planted}</title></head><body>${"Mock text. ".repeat(200)}</body></html>`) }),
    );
    const wire = wireOf(events);
    assert.match(wire, SUPPLIER_WORDS, "SUPPLIER_WORDS sees « OpenAI »");
    assert.match(wire, FRENCH_TEXT, "FRENCH_TEXT sees « manquante » / « introuvable »");
    assert.match(wire, /message|detail/i, "the message / detail check sees « detail »");
    assert.match(wire, PROVIDER_FRAGMENTS, "PROVIDER_FRAGMENTS sees « sk-proj » / « MOCK » / « 401 »");
    assert.match(wire, AGENT_MESSAGE, "AGENT_MESSAGE sees « manquante »");
  });

  await test("presence control (same helper): an old-style agent event with an `error` field is caught", () => {
    // No seam makes today's code send an agent `error` field (that is the
    // fix), so the old event shape is serialised with the SAME wireOf.
    const wire = wireOf([{ type: "agent", agent: "hours", status: "error", error: "Request failed" }]);
    assert.doesNotMatch(wire, /manquante/i, "the planted message has no French word: only the field can match");
    assert.match(wire, AGENT_MESSAGE, "AGENT_MESSAGE sees the `error` field");
  });

  await test("a provider 401 echoing a masked key: the logged detail is scrubbed (status + code kept)", async () => {
    // MOCK key and MOCK body only. The extraction agents call the model with
    // the global fetch: stub it for the model URL, for this test only.
    const realFetch = globalThis.fetch;
    process.env.OPENAI_API_KEY = "mock-not-a-key";
    const body = JSON.stringify({
      error: {
        message: "Incorrect API key provided: sk-proj-********************MOCK. You can find your API key at https://platform.example.com/account/api-keys.",
        type: "invalid_request_error",
        param: null,
        code: "invalid_api_key",
      },
    });
    globalThis.fetch = (async () =>
      new Response(body, { status: 401, headers: { "content-type": "application/json" } })) as typeof fetch;
    try {
      const { events, logs } = await run(
        "https://shop.example",
        net({ site: () => html(`<html><head><title>Mock shop</title></head><body>${"Mock text. ".repeat(200)}</body></html>`) }),
      );
      const agentLogs = logs.filter((l) => l.event === "website_scan_agent_failed");
      assert.equal(agentLogs.length, 6, JSON.stringify(logs));
      for (const l of agentLogs) {
        const detail = String(l.metadata?.detail);
        assert.match(detail, /status=401/);
        assert.match(detail, /code=invalid_api_key/);
        for (const fragment of ["sk-proj", "MOCK", "****", "mock-not-a-key"]) {
          assert.ok(!detail.includes(fragment), `log detail contains ${fragment}: ${detail}`);
        }
      }
      const wire = wireOf(events);
      assert.match(wire, /"type":"agent","agent":"\w+","status":"error"/, "the agent errors are on the wire");
      assert.doesNotMatch(wire, PROVIDER_FRAGMENTS, "nothing of the provider answer on the wire");
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.OPENAI_API_KEY;
    }
  });

  console.log("website-scan-error-codes: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
