// The hook driver's store (scripts/tests/lib/react-hook-driver.ts), in its own
// module so the test reads it as a plain named export.
// `effects`: when an array, the driven useEffect records each effect there
// (a test runs them, and their cleanups, as a mount / unmount); otherwise a no-op.
export const driver: { store: unknown[] | null; cursor: number; effects?: (() => void | (() => void))[] | null } = { store: null, cursor: 0, effects: null };
