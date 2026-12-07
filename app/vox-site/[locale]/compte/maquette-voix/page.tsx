// MOCKUP ROUTE (voice module, before M2's contract; this branch has NO PR):
// the real « Voix et style » components on MOCK data, for the VP's design
// review. Replaced by the real wiring (the agent page + the wizard) in M2;
// deleted before any PR. Behind the vox session like every /compte page.
import { requireVox } from "../../guard";

import { VoiceStyleMockHost, type MockView } from "./mock-host";

const VIEWS: readonly MockView[] = ["tenant", "grok", "admin", "preset", "wizard"];

export default async function VoiceStyleMockPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ view?: string }> }) {
  const locale = await requireVox((await params).locale);
  const v = (await searchParams).view;
  const view = VIEWS.find((x) => x === v) ?? "tenant";
  return <VoiceStyleMockHost locale={locale} view={view} />;
}
