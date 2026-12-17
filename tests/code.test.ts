import test from 'node:test';
import assert from 'node:assert/strict';
import { executeCodeBlock, supportedLanguages } from '../src/code.ts';
import { tmpdir } from 'node:os';

test('supported languages list', () => {
  const langs = supportedLanguages();
  for (const l of ['sh', 'bash', 'python3', 'node', 'ruby', 'perl']) {
    assert.ok(langs.includes(l));
  }
});

test('shell, node and python blocks execute', async () => {
  const sh = await executeCodeBlock('sh', 'echo "hi $((2+3))"', tmpdir());
  assert.equal(sh.ok, true);
  assert.equal(sh.output, 'hi 5');

  const node = await executeCodeBlock('node', 'console.log(6 * 7)', tmpdir());
  assert.equal(node.ok, true);
  assert.equal(node.output, '42');

  const py = await executeCodeBlock('python3', 'print("jojo".upper())', tmpdir());
  if (py.error && /ENOENT/.test(py.error)) {
    // python3 is optional in some environments
    assert.ok(true);
  } else {
    assert.equal(py.ok, true);
    assert.equal(py.output, 'JOJO');
  }
});

test('failing block reports exit code and stderr', async () => {
  const r = await executeCodeBlock('sh', 'echo oops >&2; exit 3', tmpdir());
  assert.equal(r.ok, false);
  assert.equal(r.exitCode, 3);
  assert.match(r.output, /oops/);
  const bad = await executeCodeBlock('brainfuck', '+++', tmpdir());
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? '', /Unsupported/);
});
