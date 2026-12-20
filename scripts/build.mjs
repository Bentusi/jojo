import { build } from 'esbuild';
import { chmodSync } from 'node:fs';

await build({
  entryPoints: ['src/index.tsx'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  outfile: 'dist/coo.js',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'info',
});

chmodSync('dist/coo.js', 0o755);
