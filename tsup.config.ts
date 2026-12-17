import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['backend/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'es2022',
  outDir: 'dist/backend',
  clean: true,
  sourcemap: true,
  // Keep the node: prefix in built-in imports. tsup's protocol stripping does not know node:sqlite.
  removeNodeProtocol: false,
});
