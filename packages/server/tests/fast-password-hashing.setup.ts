import { vi } from 'vitest';

// The auth store seeds an admin (cost 12) and a viewer (cost 10) with bcryptjs,
// pure JavaScript, on every initialize(). Six test files initialize a fresh store
// before each test, so on a busy CI runner that setup alone passed vitest's 10 s
// hook limit. Tests check who may sign in, not how slow a hash is: they hash at
// cost 4. compare() reads the cost from the hash, so checks still run for real.
// Production code is unchanged and still asks for its own cost.
vi.mock('bcryptjs', async importOriginal => {
  const actual = await importOriginal<typeof import('bcryptjs')>();
  const real = (actual as { default?: typeof actual }).default ?? actual;
  const hash = (password: string, _cost: number | string) => real.hash(password, 4);
  const fast = { ...real, hash };
  return { ...fast, default: fast };
});
