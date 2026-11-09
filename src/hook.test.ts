import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hookScript, installHook, readHookMode } from './hook.js';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

async function repo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-hook-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  await writeFile(join(dir, 'README.md'), '# p\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'init']);
  return dir;
}

/** The hook path as git reports it, never assembled by hand. */
function hookPath(dir: string): string {
  return resolve(dir, git(dir, ['rev-parse', '--git-path', 'hooks/pre-commit']).trim());
}

/** Run the generated hook the way git would. */
function runHook(dir: string): { code: number | null; stderr: string } {
  const result = spawnSync('sh', [hookPath(dir)], { cwd: dir, encoding: 'utf8' });
  return { code: result.status, stderr: result.stderr };
}

async function stage(dir: string, relativePath: string, content = '# x\n'): Promise<void> {
  const target = join(dir, relativePath);
  await mkdir(join(target, '..'), { recursive: true });
  await writeFile(target, content);
  git(dir, ['add', relativePath]);
}

test('hookScript bakes the mode into the file', () => {
  const strict = hookScript('strict');
  assert.match(strict, /^#!\/bin\/sh\n/);
  assert.match(strict, /^# skilly-mode: strict$/m);
  assert.match(strict, /^# >>> skilly:pre-commit >>>$/m);
  assert.match(strict, /^# <<< skilly:pre-commit <<<$/m);
  assert.match(strict, /^exit 1$/m);
  assert.ok(strict.includes("patterns='^(skills-lock\\.json|\\.agents/skills|"), 'the lock and every install root are matched');
  assert.ok(strict.includes('.config/pi/agent/skills'), 'agent directories outside the dot-dir root are matched');

  const warn = hookScript('warn');
  assert.match(warn, /^# skilly-mode: warn$/m);
  assert.match(warn, /^exit 0$/m);
});

test('installHook writes an executable hook and readHookMode reads it back', async () => {
  const dir = await repo();
  const written = await installHook(dir, 'strict');
  assert.equal(written.error, null);
  assert.equal(written.changed, true);
  assert.equal(written.file, hookPath(dir));
  assert.equal(await readHookMode(dir), 'strict');

  const info = await stat(written.file!);
  assert.notEqual(info.mode & 0o111, 0, 'the hook must be executable');

  const again = await installHook(dir, 'strict');
  assert.equal(again.changed, false);
});

test('readHookMode is null when skilly wrote no hook', async () => {
  const dir = await repo();
  assert.equal(await readHookMode(dir), null);
});

test('installHook refuses a pre-commit hook it did not write', async () => {
  const dir = await repo();
  const file = hookPath(dir);
  const foreign = '#!/bin/sh\necho mine\n';
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, foreign);

  const result = await installHook(dir, 'warn');
  assert.equal(result.changed, false);
  assert.match(result.error ?? '', /not written by skilly/);
  assert.equal(await readFile(file, 'utf8'), foreign);
});

test('changing the mode rewrites the skilly block and keeps what follows it', async () => {
  const dir = await repo();
  await installHook(dir, 'strict');
  const file = hookPath(dir);
  const appended = `${await readFile(file, 'utf8')}echo later\n`;
  await writeFile(file, appended);

  const result = await installHook(dir, 'warn');
  assert.equal(result.error, null);
  assert.equal(result.changed, true);
  assert.equal(await readHookMode(dir), 'warn');

  const text = await readFile(file, 'utf8');
  assert.equal(text.match(/# >>> skilly:pre-commit >>>/g)?.length, 1);
  assert.match(text, /^echo later$/m);
});

test('installHook dry run reports the change without writing', async () => {
  const dir = await repo();
  const result = await installHook(dir, 'strict', { dryRun: true });
  assert.equal(result.error, null);
  assert.equal(result.changed, true);
  assert.equal(await readHookMode(dir), null);
});

test('strict hook blocks a staged lock and mutates nothing', async () => {
  const dir = await repo();
  await installHook(dir, 'strict');
  await stage(dir, 'skills-lock.json', JSON.stringify({ version: 3, skills: { a: { source: 'o/r' } } }));
  const before = git(dir, ['status', '--porcelain']);
  const lockBefore = await readFile(join(dir, 'skills-lock.json'), 'utf8');

  const run = runHook(dir);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /commit blocked/);
  assert.match(run.stderr, /skills-lock\.json/);

  assert.equal(git(dir, ['status', '--porcelain']), before);
  assert.equal(await readFile(join(dir, 'skills-lock.json'), 'utf8'), lockBefore);
});

test('strict hook blocks a staged install path', async () => {
  const dir = await repo();
  await installHook(dir, 'strict');

  await stage(dir, '.agents/skills/foo/SKILL.md');
  assert.equal(runHook(dir).code, 1);

  await stage(dir, '.claude/skills/bar/SKILL.md');
  const run = runHook(dir);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /\.claude\/skills\/bar\/SKILL\.md/);
});

test('strict hook blocks a staged deletion of the lock', async () => {
  const dir = await repo();
  await writeFile(join(dir, 'skills-lock.json'), JSON.stringify({ version: 3, skills: {} }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  await installHook(dir, 'strict');

  git(dir, ['rm', '-q', 'skills-lock.json']);
  const run = runHook(dir);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /skills-lock\.json/);
});

test('strict hook lets an unrelated commit through', async () => {
  const dir = await repo();
  await installHook(dir, 'strict');
  await stage(dir, 'src/app.ts', 'export const x = 1;\n');
  const run = runHook(dir);
  assert.equal(run.code, 0);
  assert.equal(run.stderr, '');
});

test('warn hook prints a warning and lets the commit through', async () => {
  const dir = await repo();
  await installHook(dir, 'warn');
  await stage(dir, '.agents/skills/foo/SKILL.md');

  const run = runHook(dir);
  assert.equal(run.code, 0);
  assert.match(run.stderr, /WARNING/);
  assert.match(run.stderr, /\.agents\/skills\/foo\/SKILL\.md/);
  assert.match(run.stderr, /skilly hook --strict/);

  const commit = spawnSync('git', ['commit', '-qm', 'installed foo'], { cwd: dir, encoding: 'utf8' });
  assert.equal(commit.status, 0, commit.stderr);
});
