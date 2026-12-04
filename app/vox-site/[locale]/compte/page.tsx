import { redirect } from "next/navigation";

import { voxHref } from "@/components/vox/routes";

import { requireVox } from "../guard";

// Task G: "/compte" is the customer space's door. The signed-in home is
// "Mes agents" (/compte/agents), which itself sends a signed-out visitor to
// the vox sign-in page and shows an account with no agent its empty state.
export default async function VoxAccountHome({ params }: { params: Promise<{ locale: string }> }) {
  redirect(voxHref(await requireVox((await params).locale), "agents"));
}
