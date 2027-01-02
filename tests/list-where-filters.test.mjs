import test from 'node:test';
import assert from 'node:assert/strict';
import { runCli, makeTempDir } from './helpers.mjs';

function setupCollection() {
  const collectionPath = makeTempDir('mtn-list-where-');
  let result = runCli(['init', collectionPath]);
  assert.equal(result.status, 0, result.stderr || result.stdout);

  const tasks = [
    'Build CLI #work high due:today',
    'Write docs #work low due:tomorrow',
    'Buy milk #personal high due:yesterday',
    'Old chore #work high due:yesterday',
  ];

  for (const task of tasks) {
    result = runCli(['create', '--path', collectionPath, task]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }

  result = runCli(['complete', '--path', collectionPath, 'Old chore']);
  assert.equal(result.status, 0, result.stderr || result.stdout);

  return collectionPath;
}

test('--where composes with --tag, --priority, --status, --due, and --overdue', () => {
  const collectionPath = setupCollection();

  // --where combined with --tag
  let result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'priority == "high"',
    '--tag',
    'work',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  let titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Old chore', 'Build CLI']);

  // --where combined with --priority
  result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'status == "open"',
    '--priority',
    'low',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Write docs']);

  // --where combined with --status
  result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'priority == "high"',
    '--status',
    'open',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Buy milk', 'Build CLI']);

  // --where combined with --due
  result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'priority == "high"',
    '--due',
    'today',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Build CLI']);

  // --where combined with --overdue
  result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'priority == "high"',
    '--overdue',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Buy milk']);

  // --where alone still allows querying completed tasks directly
  result = runCli([
    'list',
    '--path',
    collectionPath,
    '--where',
    'status == "done"',
    '--json',
  ]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  titles = JSON.parse(result.stdout).map((t) => t.title);
  assert.deepEqual(titles, ['Old chore']);
});
