"use client";

import { VoxError } from "@/components/vox/StatusPage";

// Task G: an error thrown by a vox page, inside the vox shell (this
// segment's root layout stays). The error itself is never shown: no
// message, no digest; only a retry (Next 16's unstable_retry).
export default function VoxErrorPage({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return <VoxError retry={unstable_retry} />;
}
