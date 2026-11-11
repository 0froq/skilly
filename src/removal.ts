import { lstat, readlink, realpath, rm, stat, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { buildListArgs, buildRemoveArgs } from './commands.js';
import { AGENT_SKILL_DIRS } from './layout.js';
import { skillsFromListResult } from './load.js';
import {
  clampSelection,
  compareSkills,
  entryIndexOf,
  pruneUpdates,
  selectedSkill,
  selectedSkills,
  type AppModel,
  type SkillRow,
} from './model.js';
import { formatCommandLine, runSkills, type SkillsResult } from './skills-cli.js';
import { stripAnsi, stripNpmNoise } from './text.js';

export interface RemovalCall {
  args: string[];
  cwd: string;
}

export interface RemovalOutcome {
  skills: SkillRow[];
  notice: string;
  log: string;
  removed: boolean;
  calls: RemovalCall[];
  /** Untracked directory leftovers that need purge confirmations. */
  leftover: SkillRow[];
}

export function inRemovalScope(skill: SkillRow, scope: { global: boolean; projectPath: string | null }): boolean {
  if (scope.global) return skill.scope === 'global';
  return skill.scope === 'project' && skill.projectPath === scope.projectPath;
}

/**
 * Rows the cursor points at: marked rows win, else the selection. A1 settles
 * that remove is always allowed; the confirmation carries the risk instead.
 */
export function removalTargets(
  model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'selected' | 'marked'>,
): SkillRow[] {
  return model.marked.length === 0
    ? selectedSkills(model)
    : model.skills.filter((row) => model.marked.includes(row.id));
}

export function replaceScopeSkills(
  skills: readonly SkillRow[],
  scope: { global: boolean; projectPath: string | null },
  next: readonly SkillRow[],
): SkillRow[] {
  return [...skills.filter((skill) => !inRemovalScope(skill, scope)), ...next].sort(compareSkills);
}

/** A directory whose rows a command just rewrote. */
export interface ScopeKey {
  global: boolean;
  projectPath: string | null;
}

/**
 * Put the rows of the scopes a command touched back on screen without taking the
 * screen away: the cursor keeps its skill, answers outside those scopes survive,
 * marks stay. A command knows which scopes it changed, so it never needs the
 * full sweep `r` runs.
 */
export function withScopeRefresh(
  model: AppModel,
  landed: readonly { scope: ScopeKey; skills: readonly SkillRow[] }[],
  notice: string,
): AppModel {
  const previous = selectedSkill(model);
  const skills = landed.reduce(
    (rows, item) => replaceScopeSkills(rows, item.scope, item.skills),
    model.skills,
  );
  let next: AppModel = {
    ...model,
    phase: { type: 'browse' },
    skills,
    updates: pruneUpdates(skills, model.updates),
    notice,
    scan: null,
  };
  next = clampSelection(next);
  if (previous) {
    const index = entryIndexOf(next, previous.id);
    if (index >= 0) next = { ...next, selected: index };
  }
  return next;
}

export function removalHint(output: string): string | null {
  const text = stripNpmNoise(stripAnsi(output));
  const unmatched = text.match(/No matching skills found[^\n]*/i) ?? text.match(/No skills found to remove\.?/i);
  if (unmatched?.[0]) return unmatched[0].replace(/\s+/g, ' ').trim();
  return null;
}

async function realPathOrResolve(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

/** `.agents/skills/<name>` or a known agent skills dir entry for this row, else null. */
export async function canonicalInstallPath(skill: SkillRow, home: string): Promise<string | null> {
  if (!skill.path) return null;
  const name = basename(skill.path);
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) return null;
  const root = skill.scope === 'global' ? home : skill.projectPath;
  if (!root) return null;
  const dirs = ['.agents/skills', ...AGENT_SKILL_DIRS];
  const parent = await realPathOrResolve(dirname(resolve(skill.path)));
  for (const dir of dirs) {
    const base = resolve(root, dir);
    const baseReal = await realPathOrResolve(base);
    if (baseReal === parent) return join(base, name);
  }
  return null;
}

function sameLinkTarget(linkPath: string, recorded: string, current: string): boolean {
  const base = dirname(linkPath);
  return resolve(base, recorded) === resolve(base, current);
}

/**
 * Unlink one canonical skill symlink. Refuses real directories and a target
 * that no longer matches the link recorded on the selected row.
 */
export async function unlinkCanonicalSkillSymlink(skill: SkillRow, home: string): Promise<{ ok: true; target: string } | { ok: false; reason: string }> {
  if (skill.status !== 'untracked' || skill.layout.kind !== 'symlink' || !skill.layout.target) {
    return { ok: false, reason: 'not an untracked symlink install' };
  }
  // A4: git wins over the skills CLI status, so a committed path is never unlinked.
  if (skill.workspace === 'tracked' || skill.workspace === 'dirty') {
    return { ok: false, reason: 'path is committed to git' };
  }
  const linkPath = await canonicalInstallPath(skill, home);
  if (!linkPath) return { ok: false, reason: 'path is not the canonical skill install' };
  let info;
  try {
    info = await lstat(linkPath);
  } catch {
    return { ok: false, reason: 'install path is missing' };
  }
  if (!info.isSymbolicLink()) return { ok: false, reason: 'install path is not a symlink' };
  let current: string;
  try {
    current = await readlink(linkPath);
  } catch {
    return { ok: false, reason: 'could not read the symlink' };
  }
  if (!sameLinkTarget(linkPath, skill.layout.target, current)) {
    return { ok: false, reason: 'symlink target changed' };
  }
  let reread: string;
  try {
    reread = await readlink(linkPath);
  } catch {
    return { ok: false, reason: 'symlink changed' };
  }
  if (reread !== current) return { ok: false, reason: 'symlink target changed' };
  try {
    await stat(join(linkPath, 'SKILL.md'));
  } catch {
    return { ok: false, reason: 'symlink does not point at a SKILL.md' };
  }
  try {
    await unlink(linkPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unlink failed';
    return { ok: false, reason: message };
  }
  const targetPath = resolve(dirname(linkPath), current);
  try {
    const targetInfo = await lstat(targetPath);
    if (!targetInfo.isDirectory()) return { ok: false, reason: 'symlink target is no longer a directory' };
  } catch {
    return { ok: false, reason: 'symlink was removed but its target is missing' };
  }
  try {
    await lstat(linkPath);
    return { ok: false, reason: 'symlink still exists' };
  } catch {
    return { ok: true, target: targetPath };
  }
}

export function withRemoval(model: AppModel, outcome: RemovalOutcome): AppModel {
  const previous = selectedSkill(model);
  let next: AppModel = {
    ...model,
    phase: outcome.leftover.length > 0 ? { type: 'confirm-purge' } : { type: 'browse' },
    skills: outcome.skills,
    leftover: outcome.leftover,
    notice: outcome.notice,
    logText: outcome.log,
    scan: null,
  };
  next = clampSelection(next);
  if (next.marked.length > 0) {
    const alive = new Set(next.skills.map((row) => row.id));
    next = { ...next, marked: next.marked.filter((id) => alive.has(id)) };
  }
  const firstLeftover = outcome.leftover[0];
  if (firstLeftover) {
    const index = entryIndexOf(next, firstLeftover.id);
    if (index >= 0) return { ...next, selected: index };
  }
  if (!previous) return next;
  const index = entryIndexOf(next, previous.id);
  if (index >= 0) return { ...next, selected: index };
  return next;
}

export async function performRemoval(input: {
  skill: SkillRow;
  skills: readonly SkillRow[];
  home: string;
  signal?: AbortSignal;
  invoke?: (args: readonly string[], cwd: string, signal?: AbortSignal) => Promise<SkillsResult>;
}): Promise<RemovalOutcome> {
  const { skill } = input;
  if (skill.scope === 'project' && !skill.projectPath) {
    return {
      skills: [...input.skills],
      notice: `Not removed: ${skill.name} has no project directory`,
      log: '',
      removed: false,
      calls: [],
      leftover: [],
    };
  }
  const global = skill.scope === 'global';
  const cwd = global ? input.home : skill.projectPath ?? input.home;
  const invoke = input.invoke ?? ((args: readonly string[], dir: string, signal?: AbortSignal) => runSkills(args, { cwd: dir, signal, timeoutMs: 120_000 }));
  const removeArgs = buildRemoveArgs({ global, name: skill.name });
  const calls: RemovalCall[] = [{ args: [...removeArgs], cwd }];
  const removed = await invoke(removeArgs, cwd, input.signal);
  const output = `${removed.stdout}\n${removed.stderr}`;
  const removeLog = commandLog(removeArgs, cwd, output);
  if (removed.aborted || removed.timedOut) {
    return {
      skills: [...input.skills],
      notice: `Not removed: ${skill.name} ${removed.timedOut ? 'timed out' : 'was cancelled'}`,
      log: removeLog,
      removed: false,
      calls,
      leftover: [],
    };
  }
  const listArgs = buildListArgs(global);
  const listedResult = await invoke(listArgs, cwd, input.signal);
  const listed = await skillsFromListResult({ global, cwd }, listedResult);
  calls.push({ args: listArgs, cwd });
  if (listed.error) {
    return {
      skills: [...input.skills],
      notice: `Not removed: could not verify ${skill.name}. ${listed.error}`,
      log: `${removeLog}\nverify failed: ${listed.error}`,
      removed: false,
      calls,
      leftover: [],
    };
  }
  const still = listed.skills.some((row) => row.name === skill.name);
  const scope = { global, projectPath: global ? null : cwd };
  const skills = replaceScopeSkills(input.skills, scope, listed.skills);
  if (still) {
    const unlinked = await unlinkMissedSymlink(skill, listed.skills, input.home);
    if (!unlinked.ok) {
      const hint = removalHint(output);
      const reason = unlinked.reason === 'not an untracked symlink install' ? hint : unlinked.reason;
      return {
        skills,
        notice: reason ? `Not removed: ${skill.name}. ${reason}` : `Not removed: ${skill.name} is still installed`,
        log: `${removeLog}\nverified: still installed`,
        removed: false,
        calls,
        leftover: [],
      };
    }
    const againResult = await invoke(listArgs, cwd, input.signal);
    const again = await skillsFromListResult({ global, cwd }, againResult);
    calls.push({ args: [...listArgs], cwd });
    if (again.error) {
      return {
        skills,
        notice: `Removed ${skill.name} link, but could not verify. ${again.error}`,
        log: `${removeLog}\nunlinked ${unlinked.linkPath}\nverify failed: ${again.error}`,
        removed: true,
        calls,
        leftover: [],
      };
    }
    const next = replaceScopeSkills(input.skills, scope, again.skills);
    let leftover: SkillRow | null = null;
    for (const row of again.skills) {
      if (row.name !== skill.name || row.status !== 'untracked') continue;
      if (await isPurgeableDirectory(row, input.home)) {
        leftover = row;
        break;
      }
    }
    if (leftover) {
      return {
        skills: next,
        notice: `Unlinked ${skill.name}. A copy remains at ${leftover.path} — purge it?`,
        log: `${removeLog}\nunlinked ${unlinked.linkPath}\nverified: real directory remains`,
        removed: true,
        calls,
        leftover: leftover ? [leftover] : [],
      };
    }
    if (again.skills.some((row) => row.name === skill.name)) {
      return {
        skills: next,
        notice: `Not removed: ${skill.name} is still installed`,
        log: `${removeLog}\nunlinked ${unlinked.linkPath}\nverified: still installed`,
        removed: false,
        calls,
        leftover: [],
      };
    }
    return {
      skills: next,
      notice: `Removed ${skill.name}`,
      log: `${removeLog}\nunlinked ${unlinked.linkPath}\nverified: gone`,
      removed: true,
      calls,
      leftover: [],
    };
  }
  return {
    skills,
    notice: `Removed ${skill.name}`,
    log: `${removeLog}\nverified: gone`,
    removed: true,
    calls,
    leftover: [],
  };
}

/**
 * Remove several skills one by one (each call verifies its own scope).
 * Stops early on abort. Leftovers from every skill are queued together.
 */
export async function performBatchRemoval(input: {
  skills: readonly SkillRow[];
  all: readonly SkillRow[];
  home: string;
  signal?: AbortSignal;
  invoke?: (args: readonly string[], cwd: string, signal?: AbortSignal) => Promise<SkillsResult>;
}): Promise<RemovalOutcome> {
  if (input.skills.length === 0) {
    return { skills: [...input.all], notice: 'No skill selected', log: '', removed: false, calls: [], leftover: [] };
  }
  let skills: SkillRow[] = [...input.all];
  const calls: RemovalCall[] = [];
  const logs: string[] = [];
  const leftovers: SkillRow[] = [];
  const names = input.skills.map((row) => row.name).join(', ');
  let removed = 0;
  let failed = 0;
  for (const skill of input.skills) {
    if (input.signal?.aborted) break;
    const outcome = await performRemoval({
      skill,
      skills,
      home: input.home,
      signal: input.signal,
      invoke: input.invoke,
    });
    skills = outcome.skills;
    calls.push(...outcome.calls);
    if (outcome.log) logs.push(outcome.log);
    leftovers.push(...outcome.leftover);
    if (outcome.removed) removed += 1;
    else failed += 1;
    const lastCall = outcome.calls[0];
    if (outcome.notice.includes('was cancelled') || (lastCall && /timed out/i.test(outcome.notice))) break;
  }
  const parts: string[] = [];
  if (removed > 0) parts.push(`Removed ${removed}`);
  if (failed > 0) parts.push(`${failed} not removed`);
  const suffix = leftovers.length > 0 ? `. ${leftovers.length} cop${leftovers.length === 1 ? 'y' : 'ies'} left` : '';
  return {
    skills,
    notice: `${parts.join(', ') || `Nothing removed`} (${names})${suffix}`,
    log: logs.join('\n'),
    removed: removed > 0 && failed === 0,
    calls,
    leftover: leftovers,
  };
}

/** True when the row is a real directory under a known skills install dir. */
export async function isPurgeableDirectory(row: SkillRow, home: string): Promise<boolean> {
  if (row.layout.kind !== 'directory') return false;
  return (await canonicalInstallPath(row, home)) !== null;
}

/**
 * Delete a leftover untracked skill directory. Re-checks the path is a real
 * directory under a known skills install dir and holds a SKILL.md first.
 */
export async function purgeSkillDirectory(row: SkillRow, home: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  if (row.status !== 'untracked') return { ok: false, reason: 'tracked installs are removed by npx skills' };
  const target = await canonicalInstallPath(row, home);
  if (!target) return { ok: false, reason: 'path is not a known skills install' };
  let info;
  try {
    info = await lstat(target);
  } catch {
    return { ok: false, reason: 'path is missing' };
  }
  if (info.isSymbolicLink()) return { ok: false, reason: 'path is a symlink, unlink instead' };
  if (!info.isDirectory()) return { ok: false, reason: 'path is not a directory' };
  try {
    await stat(join(target, 'SKILL.md'));
  } catch {
    return { ok: false, reason: 'directory has no SKILL.md' };
  }
  try {
    await rm(target, { recursive: true, force: false });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'rm failed' };
  }
  return { ok: true, path: target };
}

async function samePath(a: string, b: string): Promise<boolean> {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return resolve(a) === resolve(b);
  }
}

async function unlinkMissedSymlink(
  skill: SkillRow,
  listed: readonly SkillRow[],
  home: string,
): Promise<{ ok: true; linkPath: string } | { ok: false; reason: string }> {
  const current = listed.find((row) => row.name === skill.name);
  if (!current?.path || !skill.path) {
    return { ok: false, reason: 'not an untracked symlink install' };
  }
  if (!(await samePath(current.path, skill.path))) {
    return { ok: false, reason: 'not an untracked symlink install' };
  }
  if (skill.status !== 'untracked' || current.status !== 'untracked') {
    return { ok: false, reason: 'not an untracked symlink install' };
  }
  const unlinked = await unlinkCanonicalSkillSymlink({ ...skill, path: current.path }, home);
  if (!unlinked.ok) return unlinked;
  return { ok: true, linkPath: current.path };
}

function commandLog(args: readonly string[], cwd: string, output: string): string {
  const text = stripNpmNoise(stripAnsi(output)).replace(/\r/g, '');
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('[') && !line.startsWith('{'));
  return [`$ ${formatCommandLine(args, cwd)}`, ...lines].join('\n');
}
