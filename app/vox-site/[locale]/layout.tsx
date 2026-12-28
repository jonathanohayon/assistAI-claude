import type { Metadata } from "next";
import { Archivo, IBM_Plex_Mono } from "next/font/google";

import { voxClientMessages } from "@/components/vox/client-messages";
import { voxDir } from "@/components/vox/locales";
import { SessionKeepAlive } from "@/components/vox/SessionKeepAlive";
import { voxBodyFrame } from "@/components/vox/body-frame";
import { SkipLink, VoxFooter, VoxHeader } from "@/components/vox/Shell";
import { ToastProvider } from "@/components/vox/Toast";
import { VoxHover } from "@/components/vox/VoxHover";
import { VoxIntlProvider } from "@/components/vox/VoxIntlProvider";
import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { VOX_ICONS } from "@/lib/vox-icon";

import { voxSignOutAction } from "./auth-actions";
import { requireVox } from "./guard";
import { VOX_NOINDEX } from "./page-metadata";
import { loadVoxDisplayZone } from "./display-zone";
import { voxSessionUserId } from "./session-source";

import "../vox.css";

// The vox site's OWN root layout (there is no app/layout.tsx, see
// app/_root/root-html.tsx). It shares nothing with today's site: its own
// tokens (../vox.css, imported here only), its own fonts (loaded here only),
// its own copy (messages/vox), its own components (components/vox).

// The faces, by role (vox.css 2.1 builds the stacks from these variables):
// a new pair of faces = only these calls. The body face is the display face
// unless a third call sets --vx-font-body-src.
// Display + body: Archivo, variable, wght 100–900 + the wdth axis (62–125; C3
// uses 100 and 125 through font-stretch: --vx-display-stretch). Mono: IBM
// Plex Mono, static 400/500/600.
const displayFace = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--vx-font-display-src",
  display: "swap",
});
const monoFace = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--vx-font-mono-src",
  display: "swap",
});

// noindex by default (T1). Task G: when SITE_INDEXABLE names vox, only the PUBLIC pages
// override it (page-metadata.ts voxPublicPageMetadata); account, auth, 404
// and error pages keep this.
// icons: vox's own (lib/vox-icon.ts); no page names any, so every vox page links these and not app/icon.svg.
export const metadata: Metadata = { ...VOX_NOINDEX, icons: VOX_ICONS };

export default async function VoxRootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await requireVox((await params).locale);
  // V4: the header's signed-in state, read here on the server.
  const userId = await voxSessionUserId();
  const signedIn = userId !== null;
  // F4: every date and time in the ACCOUNT's display zone; signed out → the vox
  // site default (display-zone.ts). Nested providers inherit it.
  const timeZone = await loadVoxDisplayZone(userId);
  return (
    <html lang={locale} dir={voxDir(locale)} data-site="vox" className={`${displayFace.variable} ${monoFace.variable}`}>
      <body>
        {/* J1: the public scope (the kit) only; auth and account pages nest their own (client-messages.ts). */}
        <VoxIntlProvider locale={locale} messages={voxClientMessages(locale, "public")} timeZone={timeZone}>
          <ToastProvider>
            <SkipLink locale={locale} />
            {/* Direction C: the kit's hover lifts (renders nothing; none under reduced motion). */}
            <VoxHover />
            {/* #507: the client-navigation keep-alive, for a signed-in visitor only. */}
            {signedIn ? <SessionKeepAlive /> : null}
            {/* #725: VOX_APP_SHELL_SERVED off = header, main, footer as before; on = the /compte pages in the app shell. */}
            {voxBodyFrame(VOX_APP_SHELL_SERVED, {
              header: <VoxHeader locale={locale} signedIn={signedIn} signOutAction={voxSignOutAction.bind(null, locale)} />,
              footer: <VoxFooter locale={locale} year={new Date().getFullYear()} />,
              children,
            })}
          </ToastProvider>
        </VoxIntlProvider>
      </body>
    </html>
  );
}
