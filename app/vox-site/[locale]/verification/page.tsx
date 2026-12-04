import type { Metadata } from "next";

import { renderVerifyPage, voxAuthMetadata } from "../auth-render";

// V4 + neutral sign-up (VP): "/verification", the check-inbox page every vox
// e-mail sign-up lands on, signed out. ?email= pre-fills the address.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "verify");
}

export default async function VoxVerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  return renderVerifyPage((await params).locale, await searchParams);
}
