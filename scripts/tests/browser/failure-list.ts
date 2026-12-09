// A browser suite's collected failures (suite 91): after its presence
// controls pass (those stay fail-fast: a blind sensor stops the run), each
// check RECORDS its failure and the suite continues; at the end it fails ONCE
// with the full list, and passes only if the list is empty.
// Pure (no Playwright): unit-tested by scripts/tests/browser-failure-list.test.ts.

export type RecordedFailure = { ctx: string; message: string };

export class FailureList {
  readonly failures: RecordedFailure[] = [];

  /** Records one failed check: its context (locale / width / iteration / previous tile) and its message. */
  record(ctx: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.failures.push({ ctx, message });
    console.error(`FAILED (recorded, the suite continues): ${ctx}: ${message.split("\n")[0]}`);
  }

  get count(): number {
    return this.failures.length;
  }

  /** The final verdict: throws ONE error listing every recorded failure; returns when none. */
  throwIfAny(): void {
    if (!this.failures.length) return;
    const lines = this.failures.map((f, i) => `  ${i + 1}. ${f.ctx}: ${f.message}`);
    throw new Error(`${this.failures.length} check(s) failed:\n${lines.join("\n")}`);
  }
}
