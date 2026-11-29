import type { Metadata } from "next";

import { requireVox } from "./guard";

// The vox site's OWN root layout (there is no app/layout.tsx, see
// app/_root/root-html.tsx). It shares nothing with today's site: no
// globals.css, no fonts, no components. V0 brings the vox shell and tokens.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function VoxRootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = await requireVox((await params).locale);
  return (
    <html lang={locale} data-site="vox">
      <body>{children}</body>
    </html>
  );
}
