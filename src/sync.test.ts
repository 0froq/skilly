import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { SkillsResult } from './skills-cli.js';
import { performSync } from './sync.js';

function result(stdout = ''): SkillsResult {
  return { code: 0, stdout, stderr: '', timedOut: false, aborted: false, command: 'skills' };
}

function listJson(projectPath: string): string {
  return JSON.stringify([
    {
      name: 'demo',
      path: join(projectPath, '.agents', 'skills', 'demo'),
      scope: 'project',
      agents: ['Claude'],
      source: '0froq/pack',
      sourceType: 'github',
      status: 'tracked',
    },
  ]);
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

test('sync refuses a project with no lock in HEAD', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-none-'));
  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
  });
  assert.deepEqual(outcome, { error: 'no skills-lock.json in HEAD — nothing to sync to' });
});

test('a skills-npm project runs experimental_sync and never touches git', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-npm-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'skills-npm': '1.0.0' } }));
  const calls: string[][] = [];
  const invoke = async (args: readonly string[]): Promise<SkillsResult> => {
    calls.push([...args]);
    return args[0] === 'experimental_sync' ? result('synced') : result(listJson(dir));
  };

  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
    invoke,
  });
  assert.equal('error' in outcome, false);
  assert.deepEqual(calls.map((args) => args[0]), ['experimental_sync', 'list']);
  if (!('error' in outcome)) {
    assert.equal(outcome.synced, true);
    assert.doesNotMatch(outcome.log, /git restore/);
  }
});

test('a plain project restores the lock then runs experimental_install', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-plain-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  await writeFile(join(dir, 'skills-lock.json'), JSON.stringify({ version: 3, skills: { demo: { source: 'o/r' } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  const committed = await readFile(join(dir, 'skills-lock.json'), 'utf8');
  await writeFile(
    join(dir, 'skills-lock.json'),
    JSON.stringify({ version: 3, skills: { demo: { source: 'o/r' }, extra: { source: 'o/r' } } }),
  );
  assert.match(git(dir, ['status', '--porcelain']), /^ M skills-lock\.json/m);

  const calls: string[][] = [];
  const invoke = async (args: readonly string[]): Promise<SkillsResult> => {
    calls.push([...args]);
    return result(listJson(dir));
  };

  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
    invoke,
  });
  assert.equal('error' in outcome, false);
  assert.deepEqual(calls.map((args) => args[0]), ['experimental_install', 'list']);
  if (!('error' in outcome)) assert.match(outcome.log, /git restore skills-lock\.json/);
  assert.equal(await readFile(join(dir, 'skills-lock.json'), 'utf8'), committed);
});

test('a failed install names the subcommand it ran', async () => {
  const npm = await mkdtemp(join(tmpdir(), 'skilly-sync-fail-npm-'));
  await writeFile(join(npm, 'package.json'), JSON.stringify({ dependencies: { 'skills-npm': '1.0.0' } }));
  const npmOutcome = await performSync({
    target: { global: false, projectPath: npm },
    skills: [],
    home: npm,
    invoke: async () => ({ ...result(), code: 1, stderr: 'boom' }),
  });
  assert.deepEqual(npmOutcome, { error: 'experimental_sync failed: boom' });

  const plain = await mkdtemp(join(tmpdir(), 'skilly-sync-fail-plain-'));
  git(plain, ['init', '-q']);
  git(plain, ['config', 'user.email', 'test@example.com']);
  git(plain, ['config', 'user.name', 'test']);
  await writeFile(join(plain, 'skills-lock.json'), JSON.stringify({ version: 3, skills: { demo: { source: 'o/r' } } }));
  git(plain, ['add', '-A']);
  git(plain, ['commit', '-qm', 'lock']);
  const plainOutcome = await performSync({
    target: { global: false, projectPath: plain },
    skills: [],
    home: plain,
    invoke: async () => ({ ...result(), code: 1, stderr: 'boom' }),
  });
  assert.deepEqual(plainOutcome, { error: 'experimental_install failed: boom' });
});
