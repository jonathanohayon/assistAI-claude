import { EmailUnverifiedGuard } from "@/components/vox/EmailUnverifiedGuard";
import { VoxMessagesScope } from "@/components/vox/MessagesScope";

import { requireVox } from "../guard";
import { voxSessionEmail } from "../session-source";

// The vox customer space (/compte/...), one layout for two jobs:
//   - J1: the customer space's client messages (components/vox/
//     client-messages.ts "account"). The root layout provides the public
//     scope only; every /compte page nests this one, so the account copy
//     never rides on a public page;
//   - #537's client backstop: an API 403 email_unverified sends the browser
//     to /<locale>/verification. The public vox pages are outside this
//     segment and never mount it.
export default async function VoxAccountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await requireVox((await params).locale);
  const email = await voxSessionEmail();
  return (
    <VoxMessagesScope locale={locale} scope="account">
      <EmailUnverifiedGuard site="vox" locale={locale} email={email} />
      {children}
    </VoxMessagesScope>
  );
}
