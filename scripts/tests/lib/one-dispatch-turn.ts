// A process of its own, for scripts/tests/call-centres-release-db.test.ts: one
// turn of the REAL dispatcher that calls one contact at most. Like the site's
// server, it goes on with its work when asked to stop. It says on its output
// that it was asked ("stopping") and that a dial was asked for ("dial"), which
// never ends.
process.on("SIGTERM", () => console.log("stopping"));
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;
(globalThis as { __campgateDialHook?: () => Promise<void> }).__campgateDialHook = () => {
  console.log("dial");
  return new Promise(() => {});
};
// Kept alive until it is killed.
setInterval(() => {}, 1_000);

async function main() {
  const { dispatchDueJobs } = await import("../../../lib/campaigns/dispatch");
  await dispatchDueJobs(1, "cron", { env: { CAMPAIGN_DISPATCH: "on" } });
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

export {};
