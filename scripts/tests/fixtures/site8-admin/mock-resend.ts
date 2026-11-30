// Test double for the "resend" package (site8-admin-db only): every e-mail
// is recorded in globalThis.__site8Mail and never leaves the process.
export type SentMail = { from: string; to: string[]; subject: string; text?: string; html?: string };
const g = globalThis as { __site8Mail?: SentMail[] };

export class Resend {
  // The constructor's key is ignored: nothing is ever sent.
  emails = {
    send: async (mail: SentMail) => {
      (g.__site8Mail ??= []).push(mail);
      return { data: { id: `mock-${g.__site8Mail.length}` }, error: null };
    },
  };
}
