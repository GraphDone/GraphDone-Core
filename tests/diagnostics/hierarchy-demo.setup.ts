import { test as setup } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as path from 'path';

/**
 * The diagnostics that open "System Overview" (overview-graph-shared) and its
 * sub-graphs need the hierarchy demo in the graph store. The geometry project
 * depends on this setup project, so a plain `npm run test:geometry` or the
 * `diagnostics` sequence seeds it first instead of failing on a missing graph.
 * `create-hierarchy-demo` only creates the demo when it is missing, and talks
 * to the same Neo4j as the server under test (NEO4J_URI, NEO4J_USER,
 * NEO4J_PASSWORD, or packages/server/.env).
 */
setup('the hierarchy demo exists', ({ baseURL }) => {
  // The seed writes to a local Neo4j. Against a remote site it would seed an
  // unrelated database (or fail and block every diagnostic), so skip there;
  // the specs that need the demo then report the missing graph themselves.
  const host = baseURL ? new URL(baseURL).hostname : 'localhost';
  setup.skip(!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host), `the app under test (${host}) is not local, so its graph store cannot be seeded from here`);
  const server = path.resolve(__dirname, '../../packages/server');
  try {
    execFileSync('npm', ['run', 'create-hierarchy-demo'], { cwd: server, stdio: 'pipe', timeout: 120_000, shell: process.platform === 'win32' });
  } catch (error: any) {
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim().split('\n').slice(-15).join('\n');
    throw new Error(`could not seed the hierarchy demo (npm run create-hierarchy-demo in packages/server):\n${output}`);
  }
});
