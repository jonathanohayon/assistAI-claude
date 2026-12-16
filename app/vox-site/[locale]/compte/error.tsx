"use client";

import { VoxAccountError } from "@/components/vox/AccountStatusPage";

// An error thrown by a /compte page, INSIDE the app shell: this boundary wraps the segment's
// pages and nested layouts, not compte/layout.tsx itself (Next's error.js). A failing /compte
// layout goes up to the vox root boundary (../error.tsx, framed by VoxStatusFrame).
// The error itself is never shown nor logged: no message, no digest, no stack.
export default function VoxAccountErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return <VoxAccountError retry={retry} />;
}
