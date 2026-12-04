// J3: the landing's three flagged hero blocks, read on the SERVER only (the
// page passes plain values down; no client file reads the environment).
// Each block renders only when its flag says on; unset in prod = nothing.
// Rules: lib/vox-hero-flag-rules.ts.
import { publicAgentTestEnabled } from "@/lib/public-agent-test/handler";
import { PUBLIC_FILES } from "@/lib/public-files";
import { demoNumber, listenSamplePath, VOX_DEMO_NUMBER_ENV, VOX_LISTEN_SAMPLE_ENV } from "@/lib/vox-hero-flag-rules";

type Env = Record<string, string | undefined>;

export type VoxHeroFlags = {
  /** PUBLIC_AGENT_TEST=on (#525's one reader): the tester. */
  tester: boolean;
  /** The listen sample's same-origin /vox/ path, or null. */
  listen: string | null;
  /** The demo number (E.164), or null. */
  demo: string | null;
};

export function voxHeroFlags(env: Env = process.env, isServedFile: (path: string) => boolean = (p) => PUBLIC_FILES.has(p)): VoxHeroFlags {
  return {
    tester: publicAgentTestEnabled(env),
    listen: listenSamplePath(env[VOX_LISTEN_SAMPLE_ENV], isServedFile),
    demo: demoNumber(env[VOX_DEMO_NUMBER_ENV]),
  };
}
