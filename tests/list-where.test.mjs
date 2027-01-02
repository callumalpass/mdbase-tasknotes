import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { makeTempDir, runCli } from './helpers.mjs';

const ready = 'triage/ready-for-agent';
const currentDay = '2001-06-10';
const dueDay = '2001-06-03';
const renamed = { status: 'state', priority: 'rank', tags: 'labels', due: 'deadline' };

function writeMarkdown(path, frontmatter) {
  writeFileSync(path, `---\n${YAML.stringify(frontmatter)}---\n`);
}

function createCollection(t, profile) {
  const root = makeTempDir('mtn-list-where-');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const typePath = join(root, '_types', 'task.md');
  const fields = profile === 'v0.3' ? renamed : {};

  if (profile === 'v0.3') {
    const init = runCli(['init', root]);
    assert.equal(init.status, 0, init.stderr || init.stdout);

    const type = YAML.parse(readFileSync(typePath, 'utf8').split('---\n')[1]);
    const schema = type.schema.value;
    const binding = type.implements.find((item) => item.contract === 'tasknotes.task');
    for (const [role, field] of Object.entries(fields)) {
      schema.properties[field] = schema.properties[role];
      delete schema.properties[role];
      if (role in type.collection.read_defaults) {
        type.collection.read_defaults[field] = type.collection.read_defaults[role];
        delete type.collection.read_defaults[role];
      }
      binding.fields[role] = field;
    }
    schema.required = schema.required.map((field) => fields[field] ?? field);
    type.match.where = { labels: { contains: 'task' } };
    writeMarkdown(typePath, type);
  } else {
    mkdirSync(join(root, '_types'));
    mkdirSync(join(root, 'tasks'));
    writeFileSync(join(root, 'mdbase.yaml'), 'spec_version: "0.2.0"\n');
    writeMarkdown(typePath, {
      name: 'task',
      match: { path_glob: 'tasks/**/*.md' },
      fields: {
        title: { type: 'string' },
        status: { type: 'enum', values: ['open', 'in-progress', 'done'] },
        priority: { type: 'enum', values: ['low', 'normal', 'high'] },
        tags: { type: 'list', items: { type: 'string' } },
        due: { type: 'date' },
      },
    });
  }

  function task(title, day, props = {}) {
    const frontmatter = {
      title,
      dateCreated: '2001-05-01T12:00:00Z',
      status: 'open',
      priority: 'normal',
      tags: ['task', ready],
      ...(day ? { due: `2001-06-${day}` } : {}),
      ...props,
    };
    const mapped = Object.fromEntries(
      Object.entries(frontmatter).map(([field, value]) => [fields[field] ?? field, value]),
    );
    writeMarkdown(join(root, 'tasks', `${title}.md`), mapped);
  }

  task('finished', '01', { status: 'done', priority: 'high' });
  task('other', '02', { status: 'in-progress', tags: ['task', `${ready}/child`] });
  task('target', '03', { priority: 'high' });
  task('low', '04', { priority: 'low' });
  task('recurring', '05', {
    status: 'in-progress',
    recurrence: 'FREQ=DAILY',
    completeInstances: [currentDay],
    skippedInstances: ['2001-06-11'],
  });
  task('archived', '06', { tags: ['task', ready, 'archive'] });
  task('today', '10');
  task('future', '12');
  task('undated');
  return root;
}

for (const profile of ['v0.2', 'v0.3']) {
  test(`list --where with flags (${profile})`, async (t) => {
    const root = createCollection(t, profile);
    const runList = (args) => runCli(['list', '--path', root, ...args]);
    const titles = (...args) => {
      const result = runList([...args, '--json']);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      return JSON.parse(result.stdout).map((task) => task.title);
    };
    const grouped = ['--where', 'title == "other" || (file.basename == "target" && file.size > 0)'];
    const doneOrTarget = ['--where', 'title == "finished" || title == "target"'];
    const noTag = ['--tag', 'triage/needs-triage'];

    await t.test('raw and ordinary flags work independently', () => {
      assert.deepEqual(titles(...grouped), ['other', 'target']);
      assert.deepEqual(titles(...doneOrTarget), ['finished', 'target']);
      assert.deepEqual(titles('--where', 'title == "archived"'), ['archived']);
      assert.deepEqual(titles(...noTag), []);
      assert.deepEqual(titles('--tag', ready), ['target', 'low', 'recurring', 'today', 'future', 'undated']);
    });

    await t.test('an absent slash tag still filters when a raw expression is present', () => {
      assert.deepEqual(titles(...grouped, ...noTag), []);
    });

    await t.test('a present slash tag filters both sides of raw OR before the limit', () => {
      assert.deepEqual(titles(...grouped, '--tag', ready, '--limit', '1'), ['target']);
      assert.deepEqual(titles(...doneOrTarget, '--tag', ready), ['finished', 'target']);
      assert.deepEqual(titles('--where', 'title == "archived"', '--tag', ready), ['archived']);
    });

    await t.test('priority filters independently and with other flags', () => {
      assert.deepEqual(titles(...grouped, '--priority', 'high'), ['target']);
      assert.deepEqual(titles(...grouped, '--tag', ready, '--priority', 'low'), []);
    });

    await t.test('due dates are parsed and filtered', () => {
      assert.deepEqual(titles(...doneOrTarget, '--due', 'June 3 2001'), ['target']);
      assert.deepEqual(titles('--due', dueDay), ['target']);
      const invalid = runList([...grouped, '--due', 'not-a-date', '--json']);
      assert.equal(invalid.status, 1, invalid.stdout);
      assert.match(invalid.stderr, /Could not parse due date/);
    });

    await t.test('status filters before limit where stored status can be used', () => {
      assert.deepEqual(titles(...doneOrTarget, '--status', 'open'), ['target']);
      assert.deepEqual(titles(...doneOrTarget, '--status', 'open', '--limit', '1'), ['target']);
      assert.deepEqual(titles(...doneOrTarget, '--status', 'done'), ['finished']);
    });

    await t.test('overdue excludes completed and not-yet-due tasks', () => {
      const overdue = ['--overdue', '--on', currentDay];
      assert.deepEqual(titles('--where', 'true', ...overdue), ['other', 'target', 'low', 'archived']);
      assert.deepEqual(titles(...doneOrTarget, ...overdue, '--limit', '1'), ['target']);
    });

    await t.test('on still determines recurring instance status', () => {
      const recurring = ['--where', 'title == "recurring"', '--tag', ready];
      assert.deepEqual(titles(...recurring, '--status', 'done', '--on', currentDay), ['recurring']);
      assert.deepEqual(titles(...recurring, '--status', 'in-progress', '--on', currentDay), []);
      assert.deepEqual(titles(...recurring, '--status', 'done', '--on', '2001-06-11'), ['recurring']);
      assert.deepEqual(titles(...recurring, '--status', 'in-progress', '--on', '2001-06-12'), ['recurring']);
    });

    await t.test('has-more reflects combined query matches', () => {
      const limited = runList([...doneOrTarget, '--tag', ready, '--limit', '1']);
      assert.equal(limited.status, 0, limited.stderr || limited.stdout);
      assert.match(limited.stdout, /use --limit to show more/);

      const fullyListed = runList([...grouped, '--tag', ready, '--limit', '1']);
      assert.equal(fullyListed.status, 0, fullyListed.stderr || fullyListed.stdout);
      assert.doesNotMatch(fullyListed.stdout, /use --limit to show more/);
    });
  });
}
