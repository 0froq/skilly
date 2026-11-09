import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { SkillsResult } from './skills-cli.js';
import { performSync, syncCommands } from './sync.js';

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

async function writeLock(dir: string, skills: Record<string, unknown>): Promise<void> {
  await writeFile(join(dir, 'skills-lock.json'), JSON.stringify({ version: 3, skills }));
}

/** A dependency that ships one skill, the way `experimental_sync` finds them. */
async function writeShippingPackage(dir: string): Promise<void> {
  const pkg = join(dir, 'node_modules', 'demo-pkg');
  await mkdir(join(pkg, 'skills', 'demo-skill'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: 'demo-pkg', version: '1.2.3' }));
  await writeFile(join(pkg, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\n---\n');
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'demo-pkg': '1.2.3' } }));
}

test('sync refuses a project that declares nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-none-'));
  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
  });
  assert.deepEqual(outcome, {
    error: 'nothing declares skills here: no skills-lock.json and no dependency ships one',
  });
});

test('a lock on disk is installed as it stands, with no git restore', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-lock-'));
  const lock = JSON.stringify({ version: 3, skills: { demo: { source: 'o/r' } } });
  await writeFile(join(dir, 'skills-lock.json'), lock);
  const calls: string[][] = [];
  const invoke = async (args: readonly string[]): Promise<SkillsResult> => {
    calls.push([...args]);
    return args[0] === 'list' ? result(listJson(dir)) : result('installed');
  };

  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
    invoke,
  });
  assert.equal('error' in outcome, false);
  assert.deepEqual(calls.map((args) => args[0]), ['experimental_install', 'list']);
  if (!('error' in outcome)) {
    assert.doesNotMatch(outcome.log, /git restore/);
    assert.deepEqual(outcome.skills.map((skill) => skill.name), ['demo']);
  }
  assert.equal(await readFile(join(dir, 'skills-lock.json'), 'utf8'), lock, 'lock is left alone');
});

test('a project whose dependencies ship skills runs experimental_sync', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-npm-'));
  await writeShippingPackage(dir);
  const calls: string[][] = [];
  const invoke = async (args: readonly string[]): Promise<SkillsResult> => {
    calls.push([...args]);
    return args[0] === 'list' ? result(listJson(dir)) : result('synced');
  };

  const outcome = await performSync({
    target: { global: false, projectPath: dir },
    skills: [],
    home: dir,
    invoke,
  });
  assert.equal('error' in outcome, false);
  assert.deepEqual(calls.map((args) => args[0]), ['experimental_sync', 'list']);
});

test('a lock and shipped skills both get their command, install first', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-both-'));
  await writeShippingPackage(dir);
  await writeLock(dir, { demo: { source: 'o/r' } });

  assert.deepEqual(
    (await syncCommands(dir, false)).map((args) => args[0]),
    ['experimental_install', 'experimental_sync'],
  );
});

test('the global scope restores its own lock', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-global-'));
  assert.deepEqual(await syncCommands(dir, true), [['experimental_install', '--json', '-y', '-g']]);
});

test('an empty lock declares nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-empty-'));
  await writeLock(dir, {});
  assert.deepEqual(await syncCommands(dir, false), []);
});

test('a failed install names the subcommand it ran', async () => {
  const npm = await mkdtemp(join(tmpdir(), 'skilly-sync-fail-npm-'));
  await writeShippingPackage(npm);
  const npmOutcome = await performSync({
    target: { global: false, projectPath: npm },
    skills: [],
    home: npm,
    invoke: async () => ({ ...result(), code: 1, stderr: 'boom' }),
  });
  assert.deepEqual(npmOutcome, { error: 'experimental_sync failed: boom' });

  const lock = await mkdtemp(join(tmpdir(), 'skilly-sync-fail-lock-'));
  await writeLock(lock, { demo: { source: 'o/r' } });
  const lockOutcome = await performSync({
    target: { global: false, projectPath: lock },
    skills: [],
    home: lock,
    invoke: async () => ({ ...result(), code: 1, stderr: 'boom' }),
  });
  assert.deepEqual(lockOutcome, { error: 'experimental_install failed: boom' });
});

test('a project that asks for recursion passes -r to experimental_sync', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-recursive-'));
  await writeShippingPackage(dir);
  await writeFile(join(dir, 'skills-npm.config.ts'), 'export default defineConfig({ recursive: true })\n');

  assert.deepEqual(await syncCommands(dir, false), [['experimental_sync', '--json', '-y', '-r']]);
});

test('recursion can be the only reason a project has anything to sync', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-sync-workspace-'));
  const dep = join(dir, 'node_modules', 'child-skill');
  await mkdir(join(dep, 'skills', 'nested'), { recursive: true });
  await writeFile(join(dep, 'package.json'), JSON.stringify({ name: 'child-skill', version: '1.0.0' }));
  await writeFile(join(dep, 'skills', 'nested', 'SKILL.md'), '---\nname: nested\n---\n');
  await mkdir(join(dir, 'packages', 'app'), { recursive: true });
  await writeFile(
    join(dir, 'packages', 'app', 'package.json'),
    JSON.stringify({ dependencies: { 'child-skill': '1.0.0' } }),
  );
  await writeFile(join(dir, 'package.json'), JSON.stringify({ workspaces: ['packages/*'] }));
  await writeFile(join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");

  assert.deepEqual(await syncCommands(dir, false), [], 'no config, no recursion');
  await writeFile(join(dir, 'skills-npm.config.ts'), 'export default defineConfig({ recursive: true })\n');
  assert.deepEqual(await syncCommands(dir, false), [['experimental_sync', '--json', '-y', '-r']]);
});
