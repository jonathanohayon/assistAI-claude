// The hook driver's store (scripts/tests/lib/react-hook-driver.ts), in its own
// module so the test reads it as a plain named export.
export const driver: { store: unknown[] | null; cursor: number } = { store: null, cursor: 0 };
