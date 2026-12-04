// A page kind's client messages (client-messages.ts): nested under the
// layout's public scope, it REPLACES those messages for its subtree. Server
// component: it picks the namespaces here, so only they reach the HTML.
import { voxClientMessages, type VoxClientScope } from "./client-messages";
import type { VoxLocale } from "./locales";
import { VoxIntlProvider } from "./VoxIntlProvider";

export function VoxMessagesScope({ locale, scope, children }: { locale: VoxLocale; scope: Exclude<VoxClientScope, "public">; children: React.ReactNode }) {
  return (
    <VoxIntlProvider locale={locale} messages={voxClientMessages(locale, scope)}>
      {children}
    </VoxIntlProvider>
  );
}
