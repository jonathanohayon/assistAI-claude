// The payment return: what is sent to VERIFY and what counts as paid. A fake
// HYP answers as its documentation says: CCode only, no amount.
import assert from "node:assert/strict";

process.env.HYP_API_URL = "http://hyp.mock.invalid/p/";
process.env.HYP_TERMINAL = "1111111111";
process.env.HYP_PASSP = "test-pass";
process.env.HYP_KEY = "test-key";

const ORDER = "11111111-1111-4111-8111-111111111111";
const GOOD = `Id=42&CCode=0&Amount=129.00&ACode=05&Order=${ORDER}&Fild1=%D7%90%20b&Fild2=x%40example.com&Coin=3&L4digit=4242&Sign=abc`;

async function main() {
  const { verifyPayment } = await import("../../lib/hyp");
  const { validateHypReturn } = await import("../../lib/billing-activation");
  const asked: string[] = [];
  let answer = "CCode=0";
  let status = 200;
  globalThis.fetch = (async (u: unknown) => {
    asked.push(String(u));
    return new Response(answer, { status });
  }) as typeof fetch;
  const last = () => asked[asked.length - 1];

  // 1. A paid return, with VERIFY's documented answer.
  const paid = await verifyPayment(`?locale=fr&${GOOD}`);
  assert.equal(paid.ok, true);
  assert.deepEqual([paid.raw.Amount, paid.raw.Order, paid.raw.Id, paid.raw.Coin, paid.raw.L4digit], ["129.00", ORDER, "42", "3", "4242"]);
  assert.equal(paid.raw.Fild1, undefined, "no customer detail is kept");
  assert.equal(paid.raw.Fild2, undefined);
  const order = { expectedAmount: 129, coin: "3", status: "pending", expiresAt: new Date(Date.now() + 60_000) };
  assert.deepEqual(validateHypReturn(order as never, paid.raw, new Date()), { ok: true });
  assert.ok(last().endsWith(`&${GOOD}`), "HYP's parameters go back in its order and encoding, without ours");

  // 2. Our fields are ours.
  for (const extra of ["Masof=2222222222", "KEY=other", "PassP=other", "What=SIGN", "what=SIGN", "Wh%61t=SIGN", "action=pay"]) {
    for (const q of [`${extra}&${GOOD}`, `${GOOD}&${extra}`]) {
      await verifyPayment(`?${q}`);
      const p = new URL(last()).searchParams;
      const names = [...p.keys()].map((k) => k.toLowerCase().trim());
      for (const [k, v] of [["action", "APISign"], ["What", "VERIFY"], ["Masof", "1111111111"], ["KEY", "test-key"], ["PassP", "test-pass"]]) {
        assert.equal(p.get(k), v, extra);
        assert.equal(names.filter((n) => n === k.toLowerCase()).length, 1, extra);
      }
    }
  }

  // 3. Authentic is not paid: the card's own code decides.
  for (const code of ["4", "6", "700", "800"]) {
    const r = await verifyPayment(`?${GOOD.replace("CCode=0", `CCode=${code}`)}`);
    assert.deepEqual([r.ok, r.confirmed, r.ccode], [false, true, code]);
  }

  // 4. Not authentic, or HYP in error: never paid.
  answer = "CCode=902";
  assert.deepEqual([(await verifyPayment(`?${GOOD}`)).ok, (await verifyPayment(`?${GOOD}`)).ccode], [false, "902"]);
  answer = "CCode=0";
  status = 500;
  assert.equal((await verifyPayment(`?${GOOD}`)).ok, false);
  status = 200;

  // 4b. No answer at all: the same, and the error (it can carry our keys) goes nowhere.
  const answering = globalThis.fetch;
  const said: string[] = [];
  const consoleError = console.error;
  console.error = (...a: unknown[]) => void said.push(a.map(String).join(" "));
  globalThis.fetch = (async (u: unknown) => Promise.reject(new Error(`failed: ${String(u)}`))) as typeof fetch;
  assert.deepEqual(await verifyPayment(`?${GOOD}`), { ok: false, confirmed: false, ccode: null, raw: {} });
  globalThis.fetch = answering;
  console.error = consoleError;
  assert.deepEqual(said, ["[hyp] VERIFY: no answer"]);

  // 5. Unsigned, incomplete or repeated: HYP is not even asked.
  const before = asked.length;
  for (const q of [GOOD.replace("&Sign=abc", ""), GOOD.replace("Sign=abc", "Sign="), GOOD.replace("Amount=129.00&", ""), `${GOOD}&Amount=1`, `${GOOD}&order=x`, `${GOOD}&CCode=0`, `%20Masof=2&${GOOD}`, `${GOOD}&What%00=SIGN`, `${GOOD}&What[]=SIGN`, `${GOOD}&a%26What%3DSIGN=1`, "", `${GOOD}&x=${"a".repeat(9000)}`]) {
    assert.equal((await verifyPayment(`?${q}`)).ok, false);
  }
  assert.equal(asked.length, before);

  // 6. An answer about another order stays visible to the caller's check.
  answer = "CCode=0&Order=another";
  assert.equal((await verifyPayment(`?${GOOD}`)).raw.Order, "another");
  console.log("hyp-return: OK");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
