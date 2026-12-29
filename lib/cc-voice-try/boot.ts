// The demo voice try's part of a server start (instrumentation.ts). SERVER-ONLY.
const takeOver = async () => (await import("@/lib/cc-voice-try/deps")).takeOverRunningRoom();

/** Takes over the running room, whatever the switch says. Never throws, never waited for. */
export function bootCcVoiceTry(run: () => Promise<void> = takeOver): void {
  void Promise.resolve()
    .then(run)
    .catch(() => console.error("[cc-voice-try] the running room could not be taken over at start"));
}
