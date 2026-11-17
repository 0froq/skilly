import { homedir } from 'node:os';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readSkillBlurb } from './blurb.js';
import { buildListArgs } from './commands.js';
import { readConfig } from './config.js';
import { discoverProjects } from './discover.js';
import { inspectLayout } from './layout.js';
import {
  classifyPath,
  isInstalledSkillPath,
  readProjectGit,
  relativeToProject,
  removedSkills,
  type ProjectGit,
} from './gitstate.js';
import {
  classifyDeclaredBy,
  compareSkills,
  skillId,
  type DeclaredBy,
  type LockState,
  type RefreshResult,
  type ScanProgress,
  type SkillRow,
} from './model.js';
import { parseSkillList, extractJson, type ListedSkill } from './parse.js';
import { readDeclaredPackageSkills, skillKey, type DeclaredPackageSkill } from './packages.js';
import { mapPool } from './pool.js';
import { runSkills, type RunSkillsOptions } from './skills-cli.js';
import { firstLine, shortenPath, stripNpmNoise } from './text.js';

interface ListTask {
  global: boolean;
  cwd: string;
  projectPath: string | null;
  label: string;
}

/** What declares the skills of one scope, read fresh from disk (C10). */
interface Declarations {
  /** Skill names in the lock that counts for this scope, or null when there is none. */
  lockNames: ReadonlySet<string> | null;
  /** True when that lock is committed in HEAD, so an update would rewrite the pin. */
  lockInHead: boolean;
  /** Where the project lock sits in git, for the section header mark (E2). */
  lockState?: LockState;
  /** Porcelain code for the lock file itself, for the section detail. */
  lockCode: string | null;
}

/** One directory's rows, delivered while the rest of the sweep is still out. */
export interface ScopeLanded {
  global: boolean;
  projectPath: string | null;
  rows: SkillRow[];
}

/**
 * Which directories a run covers. The current directory is the project scope
 * until the caller asks for more: a bare `skilly` answers for the repo you are
 * standing in, so loading home and every globbed project is a request, not a
 * default.
 */
export interface ScopeRequest {
  /** Read the global (home directory) scope as well. */
  global: boolean;
  /** Read every project the config globs match, instead of just `cwd`. */
  all: boolean;
  /** The project directory; `process.cwd()` unless the CLI overrode it. */
  cwd: string;
}

/** The request a bare `skilly` makes. */
export function cwdOnly(cwd: string = process.cwd()): ScopeRequest {
  return { global: false, all: false, cwd };
}

export interface RefreshHooks extends Pick<RunSkillsOptions, 'signal'> {
  onProgress?: (progress: ScanProgress) => void;
  /** Right after discovery, so a check can start before the listing finishes. */
  onProjects?: (projects: readonly string[]) => void;
  onScope?: (landed: ScopeLanded) => void;
}

export async function refreshAll(
  configFile: string,
  hooks: RefreshHooks = {},
  request: ScopeRequest = { global: true, all: true, cwd: process.cwd() },
): Promise<RefreshResult> {
  const report = (progress: ScanProgress): void => {
    hooks.onProgress?.(progress);
  };

  report({ label: 'Reading config', completed: 0, total: 0, current: configFile, found: 0 });
  const config = await readConfig(configFile);
  if (hooks.signal?.aborted) {
    return { globs: config.globs, projects: [], notes: [], skills: [], errors: [], log: '', aborted: true };
  }

  let projects: string[];
  const notes: string[] = [];
  if (request.all) {
    const globLabel = config.globs.length > 1 ? `${config.globs.length} globs` : (config.globs[0] ?? '');
    report({ label: 'Finding projects', completed: 0, total: 0, current: globLabel, found: 0 });
    const discovered = await discoverProjects(config.globs);
    projects = discovered.projects;
    notes.push(...discovered.notes);
  } else {
    projects = [request.cwd];
  }
  hooks.onProjects?.(projects);
  if (config.created) notes.unshift(`Created ${configFile}`);
  if (config.error) notes.unshift(config.error);

  const tasks: ListTask[] = [];
  if (request.global) tasks.push({ global: true, cwd: homedir(), projectPath: null, label: 'global' });
  for (const project of projects) {
    tasks.push({ global: false, cwd: project, projectPath: project, label: project });
  }

  let completed = 0;
  let found = 0;
  const summaries = new Map<string, string>();
  const reportList = (current: string): void => {
    report({ label: 'Listing skills', completed, total: tasks.length, current, found });
  };
  reportList(tasks[0]?.label ?? request.cwd);

  const listed = await mapPool(tasks, 3, async (task) => {
    if (hooks.signal?.aborted) return { task, aborted: true as const };
    reportList(task.label);
    const args = buildListArgs(task.global);
    const result = await runSkills(args, { cwd: task.cwd, signal: hooks.signal, timeoutMs: 90_000 });
    if (result.aborted || hooks.signal?.aborted) return { task, aborted: true as const };
    const outcome = await finishTask(task, result);
    completed += 1;
    found += outcome.skills.length;
    summaries.set(task.label, outcome.summary);
    reportList(task.label);
    hooks.onScope?.({ global: task.global, projectPath: task.projectPath, rows: outcome.skills });
    return { task, aborted: false as const, outcome };
  });

  if (hooks.signal?.aborted || listed.some((item) => item.aborted)) {
    return {
      globs: config.globs,
      projects,
      notes,
      skills: [],
      errors: [],
      log: '',
      aborted: true,
    };
  }

  const errors: string[] = [];
  const skills: SkillRow[] = [];
  for (const item of listed) {
    if (item.aborted) continue;
    errors.push(...item.outcome.errors);
    skills.push(...item.outcome.skills);
  }

  skills.sort(compareSkills);
  const logLines = [`scanned ${tasks.length} directories`];
  for (const task of tasks) {
    const line = summaries.get(task.label);
    if (line) logLines.push(line);
  }
  return {
    globs: config.globs,
    projects,
    notes,
    skills,
    errors,
    log: logLines.join('\n'),
    aborted: false,
  };
}

export async function skillsFromListResult(
  options: { global: boolean; cwd: string },
  result: Awaited<ReturnType<typeof runSkills>>,
): Promise<{ skills: SkillRow[]; error: string | null }> {
  const task: ListTask = {
    global: options.global,
    cwd: options.cwd,
    projectPath: options.global ? null : options.cwd,
    label: options.global ? 'global' : options.cwd,
  };
  if (result.aborted) return { skills: [], error: 'aborted' };
  const outcome = await finishTask(task, result);
  return { skills: outcome.skills, error: outcome.errors[0] ?? null };
}

export async function listScopeSkills(options: {
  global: boolean;
  cwd: string;
  signal?: AbortSignal;
}): Promise<{ skills: SkillRow[]; error: string | null }> {
  const result = await runSkills(buildListArgs(options.global), {
    cwd: options.cwd,
    signal: options.signal,
    timeoutMs: 90_000,
  });
  return skillsFromListResult(options, result);
}

async function finishTask(
  task: ListTask,
  result: Awaited<ReturnType<typeof runSkills>>,
): Promise<{ skills: SkillRow[]; errors: string[]; summary: string }> {
  const where = task.global ? 'global' : shortenPath(task.label);
  if (result.timedOut) {
    return { skills: [], errors: [`${where}: timed out`], summary: `${where} · timed out` };
  }
  if (result.code !== 0) {
    const message = failureText(result.stderr, result.code);
    return { skills: [], errors: [`${where}: ${message}`], summary: `${where} · ${message}` };
  }
  try {
    const parsed = parseSkillList(extractJson(result.stdout));
    const projectPath = task.projectPath;
    const usable = keepInstalled(parsed, projectPath);
    const declared = projectPath ? await readDeclaredPackageSkills(projectPath) : [];
    const rows = [...usable, ...uninstalledDeclarations(declared, usable)];
    const skipped = parsed.length - usable.length;
    const git = projectPath ? await readProjectGit(projectPath) : null;
    const removed = new Set([...removedSkills(git)].map(skillKey));
    const declarations = await readDeclarations(task, git);
    const skills = await Promise.all(rows.map((skill) => toRow(skill, task, git, declarations, removed)));
    const count = `${skills.length} skill${skills.length === 1 ? '' : 's'}${
      skipped > 0 ? ` (ignored ${skipped} outside skill dirs)` : ''
    }`;
    return { skills, errors: [], summary: `${where} · ${count}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'bad JSON';
    return { skills: [], errors: [`${where}: ${message}`], summary: `${where} · ${message}` };
  }
}

function failureText(stderr: string, code: number | null): string {
  return firstLine(stripNpmNoise(stderr)) || `exit ${code ?? '?'}`;
}

/**
 * Drop entries that name a repo's own skill sources instead of an install.
 * `skills/ghfs` publishes a skill, it does not install one.
 */
function keepInstalled(parsed: ListedSkill[], projectPath: string | null): ListedSkill[] {
  if (!projectPath) return parsed;
  const base: string = projectPath;
  return parsed.filter((skill) => skill.path === null || isInstalledSkillPath(base, skill.path));
}

/**
 * A dependency can ship a skill that was never installed (I1). The CLI only
 * reports names that reached the lock file, so these rows come from the
 * packages themselves.
 */
export function uninstalledDeclarations(
  declared: DeclaredPackageSkill[],
  listed: ListedSkill[],
): ListedSkill[] {
  const known = new Set(listed.map((skill) => skillKey(skill.name)));
  const missing: ListedSkill[] = [];
  for (const skill of declared) {
    const key = skillKey(skill.name);
    if (known.has(key)) continue;
    known.add(key);
    missing.push({
      name: skill.name,
      path: null,
      scope: 'project',
      agents: [],
      source: skill.packageName,
      sourceUrl: null,
      sourceType: 'node_modules',
      status: 'missing',
    });
  }
  return missing;
}

/**
 * The lock that declares a scope's skills: HEAD's lock for a project, since a
 * lock that exists only in the working tree declares nothing (B4), and the
 * global `~/.agents/.skill-lock.json`, which sits outside every repo (A1b).
 */
async function readDeclarations(task: ListTask, git: ProjectGit | null): Promise<Declarations> {
  if (task.global) {
    const lockNames = await readGlobalLockSkills();
    return { lockNames, lockInHead: false, lockState: lockNames === null ? undefined : 'global', lockCode: null };
  }
  const lockNames = git?.headLock ?? null;
  const lock = await readLockState(task, git);
  return { lockNames, lockInHead: lockNames !== null, lockState: lock.state, lockCode: lock.code };
}

/**
 * Where the lock sits in git (E2). A project with no repo and a lock on disk
 * reads as `ignored`: git will not take it either way, and there is no `add`
 * step to talk about.
 */
async function readLockState(
  task: ListTask,
  git: ProjectGit | null,
): Promise<{ state?: LockState; code: string | null }> {
  if (!task.projectPath) return { code: null };
  if (git === null) {
    const onDisk = await stat(join(task.projectPath, 'skills-lock.json')).then(
      () => true,
      () => false,
    );
    return onDisk ? { state: 'ignored', code: null } : { code: null };
  }
  const path = classifyPath('skills-lock.json', git);
  switch (path.workspace) {
    case 'tracked':
      return { state: 'committed', code: path.code };
    case 'dirty':
      return { state: 'modified', code: path.code };
    case 'visible':
      return { state: 'untracked', code: path.code };
    case 'ignored':
      return { state: 'ignored', code: path.code };
    default:
      return { code: null };
  }
}

/** Skill names in `~/.agents/.skill-lock.json`, or null when there is no global lock. */
export async function readGlobalLockSkills(home: string = homedir()): Promise<ReadonlySet<string> | null> {
  let text: string;
  try {
    text = await readFile(join(home, '.agents', '.skill-lock.json'), 'utf8');
  } catch {
    return null;
  }
  try {
    const lock = JSON.parse(text) as { skills?: Record<string, unknown> };
    if (!lock || typeof lock !== 'object' || !lock.skills) return new Set();
    return new Set(Object.keys(lock.skills));
  } catch {
    return null;
  }
}

async function toRow(
  skill: ListedSkill,
  task: ListTask,
  git: ProjectGit | null,
  declarations: Declarations,
  /** Names git recorded as deleted, keyed by `skillKey`. See `removedSkills`. */
  removed: ReadonlySet<string>,
): Promise<SkillRow> {
  const projectPath = task.global ? null : task.projectPath;
  const scope = task.global ? 'global' : 'project';
  const [layout, blurb] = await Promise.all([
    inspectLayout({ skillPath: skill.path }),
    readSkillBlurb(skill.path),
  ]);
  const rel = projectPath ? relativeToProject(projectPath, skill.path) : null;
  const state = rel === null ? null : classifyPath(rel, git);
  const declaredBy: DeclaredBy | undefined = classifyDeclaredBy({
    name: skill.name,
    sourceType: skill.sourceType,
    lockNames: declarations.lockNames,
  });
  return {
    id: skillId(scope, projectPath, skill.name),
    name: skill.name,
    path: skill.path,
    scope,
    projectPath,
    agents: skill.agents,
    source: skill.source,
    sourceUrl: skill.sourceUrl,
    sourceType: skill.sourceType,
    status: skill.status,
    layout,
    blurb,
    declaredBy,
    lockInHead: declarations.lockInHead,
    lockState: declarations.lockState,
    lockCode: declarations.lockCode,
    workspace: state?.workspace ?? 'unknown',
    // A missing row has no path to classify, so the deletion record is its only
    // porcelain code. Without one it stays null and reads as grey.
    gitCode: state?.code ?? (skill.path === null && removed.has(skillKey(skill.name)) ? ' D' : null),
  };
}
