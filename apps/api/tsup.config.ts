import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/db/migrate.ts', 'src/seed/bootstrap.ts', 'src/seed/sample.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // bundle the workspace shared package; keep real npm deps external
  noExternal: ['@aiec/shared'],
});
