import { VoxMessagesScope } from "@/components/vox/MessagesScope";

import { requireVox } from "../guard";

// J1: the customer space's client messages (components/vox/client-messages.ts
// "account"). The root layout provides the public scope only; every /compte
// page nests this one, so the account copy never rides on a public page.
export default async function VoxAccountLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const locale = await requireVox((await params).locale);
  return (
    <VoxMessagesScope locale={locale} scope="account">
      {children}
    </VoxMessagesScope>
  );
}
