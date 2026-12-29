// Next.js server instrumentation (node_modules/next/dist/docs/01-app/02-guides/instrumentation.md):
// register() runs ONCE when a server instance starts, before it handles a
// request. Server only: the client counterpart would be instrumentation-client.ts
// (none), so nothing here reaches a browser bundle.
//
// The server console gets the events' phone / e-mail masking
// (lib/console-mask.ts): every console.log / info / warn / error / debug /
// trace line of the process is masked before it is written. Node.js runtime
// only (node:util); the import sits inside the runtime check, as the guide
// recommends, so an Edge compile never bundles it.

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { installConsoleMask } = await import("./lib/console-mask");
    installConsoleMask();
    // The call-center demo's voice try : a room still running is taken over. Not waited for.
    const { bootCcVoiceTry } = await import("./lib/cc-voice-try/boot");
    bootCcVoiceTry();
  }
}
