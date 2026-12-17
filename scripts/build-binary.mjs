#!/usr/bin/env node
/**
 * Compile JOJO into a standalone native executable using Node.js Single
 * Executable Applications (SEA, Node >= 25.5 built-in `--build-sea`).
 *
 * Output: dist/jojo (Linux/macOS native binary, no Node.js or node_modules needed)
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const tmp = join(root, 'dist', '.sea-tmp');
mkdirSync(tmp, { recursive: true });

const bundle = join(tmp, 'jojo-bundle.mjs');
const stub = join(root, 'scripts', 'devtools-stub.mjs');
const out = join(dist, 'jojo');
const stagingOut = join(tmp, 'jojo-bin');
const configPath = join(tmp, 'sea-config.json');

// 1. Bundle everything (React, Ink, yoga wasm, JOJO source) into one ESM file.
await build({
  entryPoints: [join(root, 'src', 'index.tsx')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  alias: { 'react-devtools-core': stub },
  banner: {
    js: "import { createRequire as __jojoCreateRequire } from 'node:module'; const require = __jojoCreateRequire(import.meta.url);",
  },
  outfile: bundle,
  logLevel: 'info',
});

// Also keep a self-contained single JS file (runs with any Node >= 20, no node_modules).
const standaloneJs = join(dist, 'jojo-standalone.mjs');
writeFileSync(standaloneJs, (await import('node:fs')).readFileSync(bundle));

// 2. Ask Node to build a native single executable from the bundle.
const config = {
  main: bundle,
  mainFormat: 'module',
  // Build to a staging path first: overwriting a binary that is currently
  // running fails with ETXTBSY, while renaming over it is atomic and allowed.
  output: stagingOut,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
};
writeFileSync(configPath, JSON.stringify(config, null, 2));

try {
  execFileSync(process.execPath, ['--build-sea', configPath], { stdio: 'inherit' });
} catch (err) {
  console.error('\nFailed to build native binary with `node --build-sea` (requires Node.js >= 25.5).');
  console.error('The self-contained JS bundle is still available at: dist/jojo-standalone.mjs');
  throw err;
}

// 3. Atomically install + permissions + cleanup.
chmodSync(stagingOut, 0o755);
renameSync(stagingOut, out);
chmodSync(out, 0o755);
rmSync(tmp, { recursive: true, force: true });
if (!existsSync(out)) throw new Error('Native executable was not produced');
// 4. Package a release tarball (native binary + docs + checksum).
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const platform = `${process.platform}-${process.arch}`;
const releaseDir = join(root, 'release');
mkdirSync(releaseDir, { recursive: true });
const archive = join(releaseDir, `jojo-${version}-${platform}.tar.gz`);
execFileSync('tar', ['-czf', archive, '-C', dist, 'jojo', '-C', root, 'README.md', 'LICENSE'], { stdio: 'inherit' });
const sha = createHash('sha256').update(readFileSync(archive)).digest('hex');
writeFileSync(archive + '.sha256', `${sha}  ${archive.split('/').pop()}\n`);

console.log(`\nBuilt standalone executable: ${out}`);
console.log(`Self-contained JS bundle:   ${standaloneJs}`);
console.log(`Release archive:            ${archive}`);
console.log(`SHA256:                     ${sha}`);
