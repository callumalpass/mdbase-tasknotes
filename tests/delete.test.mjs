import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTempDir, runCli } from './helpers.mjs';

const fixture = makeTempDir('mtn-delete-fixture-');
test.after(() => rmSync(fixture, { recursive: true, force: true }));
test.before(() => {
  for (const args of [['init', fixture], ['--path', fixture, 'create', 'Target']]) {
    const result = runCli(args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});

function setup(t, hook) {
  const root = makeTempDir('mtn-delete-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(fixture, root, { recursive: true });
  const target = join(root, 'tasks', 'Target.md');
  const before = readFileSync(target);
  const reference = join(root, 'reference.md');
  function remove(...args) {
    const cli = ['--path', root, 'delete', 'tasks/Target.md', ...args];
    if (!hook) return runCli(cli);
    const preload = new URL('./fixtures/delete-hooks.mjs', import.meta.url);
    return spawnSync(process.execPath, ['--import', preload.href, 'dist/cli.js', ...cli], {
      encoding: 'utf8',
      env: { ...process.env, MTN_TEST_DELETE: hook },
    });
  }
  return { target, before, reference, remove };
}

test('delete: refuses a linked task before changing either file', (t) => {
  const { target, before, reference, remove } = setup(t);
  const link = Buffer.from('See [[Target]]\n');
  writeFileSync(reference, link);

  const result = remove();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /1 backlink/);
  assert.match(result.stdout, /reference\.md/);
  assert.match(result.stderr, /--force/);
  assert.deepEqual(readFileSync(reference), link);
  assert.deepEqual(readFileSync(target), before);
});

test('delete: removes an unlinked task', (t) => {
  const { target, remove } = setup(t);
  const result = remove();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deleted: tasks\/Target\.md/);
  assert.equal(existsSync(target), false);
});

test('delete: --force removes only the linked task', (t) => {
  const { target, reference, remove } = setup(t);
  const link = Buffer.from('See [[Target]]\n');
  writeFileSync(reference, link);
  const result = remove('--force');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deleted: tasks\/Target\.md/);
  assert.equal(existsSync(target), false);
  assert.deepEqual(readFileSync(reference), link);
});

test('delete: checks v0.3 frontmatter wikilinks', (t) => {
  const { target, before, reference, remove } = setup(t);
  writeFileSync(reference, '---\nprojects: ["[[Target]]"]\n---\n');
  const result = remove();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /reference\.md/);
  assert.deepEqual(readFileSync(target), before);
});

test('delete: fails closed on lookup error and skips lookup with --force', (t) => {
  const { target, before, reference, remove } = setup(t, 'lookup-error');
  const link = Buffer.from('See [[Target]]\n');
  writeFileSync(reference, link);
  const result = remove();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed to read reference\.md/);
  assert.deepEqual(readFileSync(target), before);
  const forced = remove('--force');
  assert.equal(forced.status, 0, forced.stderr);
  assert.equal(existsSync(target), false);
  assert.deepEqual(readFileSync(reference), link);
});

for (const args of [[], ['--force']]) {
  test(`${['delete', ...args].join(' ')}: preserves an edit made before the engine deletes`, (t) => {
    const { target, before, remove } = setup(t, 'edit');
    const result = remove(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Revision mismatch/);
    assert.deepEqual(readFileSync(target), Buffer.concat([before, Buffer.from('Concurrent edit\n')]));
  });
}
