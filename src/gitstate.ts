import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { AGENT_SKILL_DIRS } from './layout.js';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT = 15_000;
const MAX_BUFFER = 16 * 1024 * 1024;

/** Directories that hold installed skills in a project. */
export const INSTALL_ROOTS: readonly string[] = ['.agents/skills', ...AGENT_SKILL_DIRS];

/** Every project-relative path worth asking git about. */
const STATUS_PATHSPECS: readonly string[] = [...INSTALL_ROOTS, 'skills-lock.json'];

/**
 * How a path sits in the git worktree.
 * - `tracked`: known to git, no pending changes
 * - `dirty`: tracked and modified or deleted
 * - `visible`: has untracked content git would pick up
 * - `ignored`: untracked but excluded from git
 * - `unknown`: no git repo, or nothing on disk
 */
export type WorkspaceState = 'tracked' | 'dirty' | 'visible' | 'ignored' | 'unknown';

export interface GitEntry {
  /** Project-relative path. */
  path: string;
  /** Two-letter porcelain code, e.g. `M `, ` M`, `??`, `!!`. */
  code: string;
}

export interface ProjectGit {
  projectPath: string;
  entries: GitEntry[];
  /** Tracked file paths under the probed roots. */
  tracked: Set<string>;
  /** Skill names declared by HEAD's skills-lock.json, or null when HEAD has no lock. */
  headLock: Set<string> | null;
  /** `.git/info/exclude`, resolved through worktree-aware git dir discovery. */
  excludeFile: string | null;
}

export interface PathState {
  workspace: WorkspaceState;
  /**
   * The porcelain code that decided `workspace`, in git's own vocabulary:
   * `??` untracked, `!!` ignored, `A `/`M `/`MM`/` D` and so on when git has a
   * pending change, `''` when the path is committed and clean, `null` when git
   * said nothing about it.
   */
  code: string | null;
  /** Any file under this path is tracked by git. */
  tracked: boolean;
  dirty: boolean;
  untracked: boolean;
  ignored: boolean;
}

export const UNMATCHED: PathState = {
  workspace: 'unknown',
  code: null,
  tracked: false,
  dirty: false,
  untracked: false,
  ignored: false,
};

/** Read status, tracked file list, HEAD lock and exclude path for one project. */
export async function readProjectGit(
  projectPath: string,
  signal?: AbortSignal,
): Promise<ProjectGit | null> {
  const inside = await git(projectPath, ['rev-parse', '--is-inside-work-tree'], signal);
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return null;

  const [statusOut, trackedOut, headLock, excludeFile] = await Promise.all([
    git(projectPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching', '--', ...STATUS_PATHSPECS], signal),
    git(projectPath, ['ls-files', '-z', '--', ...STATUS_PATHSPECS], signal),
    readHeadLock(projectPath, signal),
    readExcludePath(projectPath, signal),
  ]);

  return {
    projectPath,
    entries: parseStatusZ(statusOut.stdout),
    tracked: new Set(splitZ(trackedOut.stdout)),
    headLock,
    excludeFile,
  };
}

/** Classify one project-relative path against the project's git state. */
export function classifyPath(relPath: string, projectGit: ProjectGit | null): PathState {
  if (!projectGit) return UNMATCHED;
  const rel = trimSlashes(relPath);
  if (!rel) return UNMATCHED;

  let dirty = false;
  let untracked = false;
  let ignored = false;
  let dirtyCode: string | null = null;
  for (const entry of projectGit.entries) {
    if (!overlaps(entry.path, rel)) continue;
    if (entry.code === '??') {
      untracked = true;
      continue;
    }
    if (entry.code === '!!') {
      ignored = true;
      continue;
    }
    dirty = true;
    dirtyCode ??= entry.code;
  }

  const tracked = hasUnder(projectGit.tracked, rel);
  const workspace: WorkspaceState = dirty
    ? 'dirty'
    : untracked
      ? 'visible'
      : tracked
        ? 'tracked'
        : ignored
          ? 'ignored'
          : 'unknown';
  const code = dirtyCode ?? (untracked ? '??' : ignored ? '!!' : tracked ? '' : null);
  return { workspace, code, tracked, dirty, untracked, ignored };
}

/**
 * Skill names whose install path git tracked in HEAD and the worktree lost, read
 * off the `D` records `readProjectGit` already collected.
 *
 * A row with no path of its own (`status=missing`) has no `gitCode` to classify,
 * so this set is the only way to tell "was committed, then deleted" from "never
 * committed at all". The second case is the normal one under C9.
 */
export function removedSkills(projectGit: ProjectGit | null): Set<string> {
  const names = new Set<string>();
  if (!projectGit) return names;
  for (const entry of projectGit.entries) {
    if (entry.code[0] !== 'D' && entry.code[1] !== 'D') continue;
    for (const root of INSTALL_ROOTS) {
      if (!entry.path.startsWith(`${root}/`)) continue;
      const name = entry.path.slice(root.length + 1).split('/')[0];
      if (name) names.add(name);
      break;
    }
  }
  return names;
}

/** Project-relative path for an absolute skill path, or null when outside the project. */
export function relativeToProject(projectPath: string, absPath: string | null): string | null {
  if (!absPath) return null;
  const base = trimSlashes(projectPath);
  if (absPath === base) return '';
  if (!absPath.startsWith(base + '/')) return null;
  return absPath.slice(base.length + 1);
}

/** True when the path lives in one of the skill install directories. */
export function isInstallPath(relPath: string): boolean {
  const rel = trimSlashes(relPath);
  return INSTALL_ROOTS.some((root) => rel === root || rel.startsWith(root + '/'));
}

/**
 * True when an absolute skill path sits in an install directory of the project.
 *
 * A repo's own `skills/<name>/SKILL.md` is a source for publishing, not an
 * installed skill: no agent working in that repo reads it. Those paths stay
 * outside skilly's model.
 */
export function isInstalledSkillPath(projectPath: string, absPath: string): boolean {
  for (const base of projectBases(projectPath)) {
    const rel = relativeToProject(base, absPath);
    if (rel !== null) return isInstallPath(rel);
  }
  return false;
}

/** A project path as written, plus its symlink-free form (macOS `/var` vs `/private/var`). */
function projectBases(projectPath: string): string[] {
  const bases = new Set<string>([trimSlashes(resolve(projectPath))]);
  try {
    bases.add(trimSlashes(realpathSync(projectPath)));
  } catch { /* the directory may be gone */ }
  return [...bases];
}

/** Skill names in HEAD's skills-lock.json, or null when there is none. */
export async function readHeadLock(
  projectPath: string,
  signal?: AbortSignal,
): Promise<Set<string> | null> {
  const shown = await git(projectPath, ['show', 'HEAD:skills-lock.json'], signal);
  if (shown.code !== 0) return null;
  try {
    const lock = JSON.parse(shown.stdout) as { skills?: Record<string, unknown> };
    if (!lock || typeof lock !== 'object' || !lock.skills) return new Set();
    return new Set(Object.keys(lock.skills));
  } catch {
    return null;
  }
}

/** `.git/info/exclude` for the project, resolved through worktree-aware git dir discovery. */
export async function readExcludePath(
  projectPath: string,
  signal?: AbortSignal,
): Promise<string | null> {
  return readGitPath(projectPath, 'info/exclude', signal);
}

/** A path inside the project's git dir, e.g. `hooks/pre-commit`, resolved through git. */
export async function readGitPath(
  projectPath: string,
  relativePath: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const found = await git(projectPath, ['rev-parse', '--git-path', relativePath], signal);
  const rel = found.stdout.trim();
  if (found.code !== 0 || !rel) return null;
  return rel.startsWith('/') ? rel : `${projectPath}/${rel}`;
}

async function git(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      timeout: GIT_TIMEOUT,
      maxBuffer: MAX_BUFFER,
      signal,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: string; stderr?: string; message?: string };
    return {
      code: typeof failure.code === 'number' ? failure.code : 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? failure.message ?? '',
    };
  }
}

/** Run a git command for a project and report whether it succeeded. */
export async function runGit(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
): Promise<{ ok: boolean; output: string }> {
  const result = await git(cwd, args, signal);
  return { ok: result.code === 0, output: (result.stderr || result.stdout).trim() };
}

export function parseStatusZ(stdout: string): GitEntry[] {
  const parts = stdout.split('\0');
  const entries: GitEntry[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const record = parts[i];
    if (!record || record.length < 4) continue;
    const code = record.slice(0, 2);
    const path = record.slice(3);
    entries.push({ path: trimSlashes(path), code });
    if (code[0] === 'R' || code[0] === 'C') i += 1;
  }
  return entries;
}

function splitZ(stdout: string): string[] {
  return stdout
    .split('\0')
    .map((item) => trimSlashes(item))
    .filter((item) => item.length > 0);
}

function hasUnder(paths: ReadonlySet<string>, rel: string): boolean {
  const prefix = rel + '/';
  for (const path of paths) {
    if (path === rel || path.startsWith(prefix)) return true;
  }
  return false;
}

/** True when one path is the other, or one contains the other. */
function overlaps(a: string, b: string): boolean {
  if (a === b) return true;
  return a.startsWith(b + '/') || b.startsWith(a + '/');
}

function trimSlashes(path: string): string {
  return path.replace(/^\.\//, '').replace(/\/+$/, '');
}
