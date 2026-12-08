// Test double for the `resend` package (persona-voice-config only): every
// send is recorded on the shared spy timeline (globalThis.__spyLog) and
// answered OK. Nothing leaves the process.
const g = globalThis as { __spyLog?: string[] };
export class Resend {
  emails = {
    send: async (msg: { to: string[] | string; subject: string }) => {
      (g.__spyLog ??= []).push(`email:send ${Array.isArray(msg.to) ? msg.to.join(",") : msg.to}`);
      return { data: { id: `mock-${g.__spyLog.length}` }, error: null };
    },
  };
}
