// #725 (4): run by scripts/tests/vox-app-shell.test.ts under
// `node --conditions=react-server --import tsx` (React's server build, where
// cache() memoizes per request). Renders a layout + page pair that both ask
// the same reader, through Next's vendored React server renderer, and prints
// the read counts as JSON. Mock data only.
import { createElement as h, type ReactNode } from "react";
import { Writable } from "node:stream";

import { onePerRequest } from "../../../app/vox-site/[locale]/compte/page-once";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderToPipeableStream } = require("next/dist/compiled/react-server-dom-webpack/server.node") as {
  renderToPipeableStream: (model: ReactNode, manifest: object, opts?: object) => { pipe: (w: Writable) => void };
};

function render(tree: ReactNode): Promise<void> {
  return new Promise((resolve, reject) => {
    const sink = new Writable({ write: (_c, _e, done) => done() });
    sink.on("finish", () => resolve());
    renderToPipeableStream(tree, {}, { onError: (e: unknown) => reject(e) }).pipe(sink);
  });
}

function pair(read: (userId: string) => Promise<{ id: string }>) {
  async function Layout({ children }: { children: ReactNode }) {
    const page = await read("user-mock");
    return h("div", { "data-rail": page.id }, children);
  }
  async function Page() {
    const page = await read("user-mock");
    return h("p", null, page.id);
  }
  return h(Layout, null, h(Page));
}

async function main() {
  const counts = { once: 0, plain: 0 };
  const once = onePerRequest(async (id: string) => {
    counts.once++;
    return { id };
  });
  const plain = async (id: string) => {
    counts.plain++;
    return { id };
  };
  await render(pair(once));
  const afterOne = counts.once;
  await render(pair(once));
  await render(pair(plain));
  process.stdout.write(JSON.stringify({ oneRequest: afterOne, twoRequests: counts.once, plainOneRequest: counts.plain }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
