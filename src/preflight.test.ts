import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fixPreflight, runPreflight } from './preflight.js';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

async function repo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-preflight-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  await writeFile(join(dir, 'README.md'), '# p\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'init']);
  return dir;
}

/** `.git/info/exclude` as a path, resolved by git instead of assumed. */
function excludePath(dir: string): string {
  return resolve(dir, git(dir, ['rev-parse', '--git-path', 'info/exclude']).trim());
}

/** The exclude file text, or an empty string when it does not exist yet. */
async function readExclude(dir: string): Promise<string> {
  return readFile(excludePath(dir), 'utf8').catch(() => '');
}

test('preflight reports nothing for a plain repo', async () => {
  const dir = await repo();
  const report = await runPreflight(dir);
  assert.ok(report);
  assert.equal(report.clean, true);
  assert.equal(report.headLock, null);
});

test('preflight restores tracked lock drift', async () => {
  const dir = await repo();
  const lock = join(dir, 'skills-lock.json');
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' }, b: { source: 'o/r' } } }));

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.equal(report.headLock, 1);
  assert.deepEqual(report.findings.map((item) => item.action), ['restore']);
  assert.deepEqual(report.findings.map((item) => item.path), ['skills-lock.json']);

  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, ['skills-lock.json']);
  const text = await readFile(lock, 'utf8');
  assert.equal((JSON.parse(text) as { skills: Record<string, unknown> }).skills.b, undefined);
  assert.equal(git(dir, ['status', '--porcelain']).trim(), '');
});

test('preflight reports untracked installs and leaves them untracked', async () => {
  const dir = await repo();
  await mkdir(join(dir, '.agents/skills/foo'), { recursive: true });
  await writeFile(join(dir, '.agents/skills/foo/SKILL.md'), '# foo\n');
  await writeFile(join(dir, 'skills-lock.json'), JSON.stringify({ version: 3, skills: { foo: {} } }));

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings.map((item) => item.action), ['untracked', 'untracked']);
  assert.deepEqual(report.patterns.sort(), ['.agents/skills/', 'skills-lock.json']);

  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, []);
  assert.equal(fixed.error, null);
  assert.doesNotMatch(await readExclude(dir), /skilly/);
  assert.match(git(dir, ['status', '--porcelain', '--untracked-files=all']), /\?\? \.agents\/skills\/foo\/SKILL\.md/);
});

test('preflight restores tracked drift and never writes an exclude block', async () => {
  const dir = await repo();
  const lock = join(dir, 'skills-lock.json');
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' }, b: { source: 'o/r' } } }));
  await mkdir(join(dir, '.agents/skills/foo'), { recursive: true });
  await writeFile(join(dir, '.agents/skills/foo/SKILL.md'), '# foo\n');

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings.map((item) => item.action), ['untracked', 'restore']);

  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, ['skills-lock.json']);
  assert.equal(fixed.error, null);
  assert.doesNotMatch(await readExclude(dir), /skilly/);
  assert.match(git(dir, ['status', '--porcelain', '--untracked-files=all']), /\?\? \.agents\/skills\/foo\/SKILL\.md/);
});

test('preflight --fix --dry-run reports the restore without doing it', async () => {
  const dir = await repo();
  const lock = join(dir, 'skills-lock.json');
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  const edited = JSON.stringify({ version: 3, skills: { a: { source: 'o/r' }, b: { source: 'o/r' } } });
  await writeFile(lock, edited);

  const report = await runPreflight(dir);
  assert.ok(report);
  const fixed = await fixPreflight(report, { dryRun: true });
  assert.deepEqual(fixed.restored, ['skills-lock.json']);
  assert.equal(fixed.dryRun, true);
  assert.equal(await readFile(lock, 'utf8'), edited);
});

test('preflight ignores a repo skill source and stays clean', async () => {
  const dir = await repo();
  await mkdir(join(dir, 'skills/mine'), { recursive: true });
  await writeFile(join(dir, 'skills/mine/SKILL.md'), '# mine\n');

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.patterns, []);
  assert.equal(report.clean, true);
});

test('preflight never reverts an edited repo skill source', async () => {
  const dir = await repo();
  const skill = join(dir, 'skills/mine/SKILL.md');
  await mkdir(join(dir, 'skills/mine'), { recursive: true });
  await writeFile(skill, '# mine\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'skill']);
  await writeFile(skill, '# mine changed\n');

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings, []);
  await fixPreflight(report);
  assert.equal(await readFile(skill, 'utf8'), '# mine changed\n');
});

test('preflight never reverts unrelated source edits', async () => {
  const dir = await repo();
  const readme = join(dir, 'README.md');
  await writeFile(readme, '# work in progress\n');
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src/app.ts'), 'export const x = 1;\n');

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings, []);
  await fixPreflight(report);
  assert.equal(await readFile(readme, 'utf8'), '# work in progress\n');
  assert.equal(await readFile(join(dir, 'src/app.ts'), 'utf8'), 'export const x = 1;\n');
});

test('preflight declines outside a worktree', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-plain-'));
  assert.equal(await runPreflight(dir), null);
});

test('preflight --fix clears a staged lock edit as well as the worktree', async () => {
  const dir = await repo();
  const lock = join(dir, 'skills-lock.json');
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' } } }));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', 'lock']);
  await writeFile(lock, JSON.stringify({ version: 3, skills: { a: { source: 'o/r' }, b: { source: 'o/r' } } }));
  git(dir, ['add', 'skills-lock.json']);
  assert.match(git(dir, ['status', '--porcelain']), /^M  skills-lock\.json/m);

  const report = await runPreflight(dir);
  assert.ok(report);
  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, ['skills-lock.json']);
  assert.deepEqual(fixed.skipped, []);
  assert.equal(git(dir, ['status', '--porcelain']), '');
});

test('a staged addition that HEAD does not have is skipped, not restored', async () => {
  const dir = await repo();
  await mkdir(join(dir, '.agents/skills/foo'), { recursive: true });
  await writeFile(join(dir, '.agents/skills/foo/SKILL.md'), '# foo\n');
  git(dir, ['add', '-A']);

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings.map((item) => [item.code, item.action]), [['A ', 'restore']]);

  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, []);
  assert.deepEqual(fixed.skipped.map((item) => item.path), ['.agents/skills/foo/SKILL.md']);
  assert.match(fixed.skipped[0]?.reason ?? '', /not in HEAD/);
  assert.match(git(dir, ['status', '--porcelain']), /^A  \.agents\/skills\/foo\/SKILL\.md/m);
});

test('preflight --fix says HEAD is unreadable instead of calling a staged path an addition', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skilly-preflight-unborn-'));
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 'test@example.com']);
  git(dir, ['config', 'user.name', 'test']);
  await mkdir(join(dir, '.agents/skills/foo'), { recursive: true });
  await writeFile(join(dir, '.agents/skills/foo/SKILL.md'), '# foo\n');
  git(dir, ['add', '-A']);

  const report = await runPreflight(dir);
  assert.ok(report);
  assert.deepEqual(report.findings.map((item) => [item.code, item.action]), [['A ', 'restore']]);

  const fixed = await fixPreflight(report);
  assert.deepEqual(fixed.restored, []);
  assert.match(fixed.skipped[0]?.reason ?? '', /could not read HEAD/);
  assert.match(git(dir, ['status', '--porcelain']), /^A  \.agents\/skills\/foo\/SKILL\.md/m);
});
