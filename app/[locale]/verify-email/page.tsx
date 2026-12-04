import { checkInboxPageProps } from "@/lib/auth/check-inbox";

import { CheckInbox } from "./verify-form";

// Neutral sign-up (VP): THE check-inbox page of reception (and leads, which
// uses reception's pages). Every e-mail sign-up lands here, whatever the
// address: no session is needed or read. The visitor types (or keeps) the
// address and the code; a correct code opens step 2 (the password, chosen
// AFTER the code), whose answer signs in and names the destination
// (lib/auth/signup-flow.ts).
export default async function VerifyEmailPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  const { locale } = await props.params;
  const { email } = await props.searchParams;
  return (
    <main className="relative flex min-h-screen items-center justify-center px-4 py-12">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 gradient-mesh" />
      <CheckInbox {...checkInboxPageProps("reception", locale, email)} />
    </main>
  );
}
