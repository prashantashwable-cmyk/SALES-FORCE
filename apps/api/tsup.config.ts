import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/cli/migrate.ts', 'src/cli/bootstrap.ts', 'src/cli/sample.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // bundle the workspace shared package; keep real npm deps external
  noExternal: ['@aiec/shared'],
});
