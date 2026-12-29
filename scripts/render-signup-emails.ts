// Renders the neutral sign-up's 12 e-mails for reading (VP review of #536):
// the code e-mail, the owner notice and its Google-only variant, each in
// fr reception, fr vox, he reception and fr leads. MOCK data only (mock hosts and
// senders, example.com addresses, the code 123456), through the REAL
// lib/email.ts functions with Resend faked in-process: nothing is sent.
// Output: ~/Desktop/aitamara-email-renders-536/ (mode 700), per e-mail
// <name>.html, <name>.txt and <name>.subject.txt (mode 600).
// Refuses to run with a real DATABASE_URL or any provider key in the env.
// Run with:  npx tsx scripts/render-signup-emails.ts
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REAL = /^(DATABASE_URL|RESEND_API_KEY|TWILIO|LIVEKIT|OPENAI|REALTIME_API_KEY|WHATSAPP|GOOGLE_CLIENT|ADMIN_ALERT|HYP)/i;

async function main() {
  const set = Object.keys(process.env).filter((k) => REAL.test(k) && process.env[k]);
  if (set.length) throw new Error(`refusing to run with real env set: ${set.join(", ")}`);
  // The harness fakes Resend and next-intl BEFORE lib/email.ts loads.
  await import("./tests/lib/email-render-harness");
  const { renderSignupEmails } = await import("./tests/lib/signup-email-renders");
  const renders = await renderSignupEmails();

  const dir = join(homedir(), "Desktop", "aitamara-email-renders-536");
  if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
  chmodSync(dir, 0o700);
  const write = (name: string, body: string) => {
    const p = join(dir, name);
    writeFileSync(p, body, { mode: 0o600 });
    chmodSync(p, 0o600);
  };
  for (const r of renders) {
    write(`${r.name}.html`, r.mail.html);
    write(`${r.name}.txt`, r.mail.text);
    write(`${r.name}.subject.txt`, `${r.mail.subject}\n`);
  }
  console.log(`${renders.length} e-mails rendered into ${dir}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
