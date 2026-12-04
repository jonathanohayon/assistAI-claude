import { EmailUnverifiedGuard } from "@/components/vox/EmailUnverifiedGuard";

import { requireVox } from "../guard";
import { voxSessionEmail } from "../session-source";

// The vox customer space (/compte/...): #537's client backstop, an API 403
// email_unverified sends the browser to /<locale>/verification. The public vox
// pages are outside this segment and never mount it.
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
    <>
      <EmailUnverifiedGuard site="vox" locale={locale} email={email} />
      {children}
    </>
  );
}
