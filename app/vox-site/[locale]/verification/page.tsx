import type { Metadata } from "next";

import { defaultVoxAuthPageDeps } from "../auth-deps";
import { renderVerifyPage, voxAuthMetadata } from "../auth-render";

// V4: "/verification", the e-mail code after a vox sign-up. Signed out →
// sign-in; already verified → "Mes agents".
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "verify");
}

export default async function VoxVerifyPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderVerifyPage((await params).locale, await defaultVoxAuthPageDeps());
}
