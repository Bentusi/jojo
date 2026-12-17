import { build } from 'esbuild';
import { chmodSync } from 'node:fs';

await build({
  entryPoints: ['src/index.tsx'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  outfile: 'dist/jojo.js',
  banner: { js: '#!/usr/bin/env node' },
  logLevel: 'info',
});

chmodSync('dist/jojo.js', 0o755);
