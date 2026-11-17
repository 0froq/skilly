import type { AgentEntryKind, LayoutInfo } from './layout.js';
import type { WorkspaceState } from './gitstate.js';
import type { SkillStatus } from './parse.js';
import type { ConsistencyPlan } from './consistency.js';
import { groupSkills, type SkillListEntry } from './groups.js';

export type { SkillStatus };

/** What installs a skill. Absent means there is no install information at all (A1). */
export type DeclaredBy = 'package' | 'lock';

/**
 * Which declaration covers a row, read fresh on every refresh (C10).
 * A dependency that ships a skills directory wins over the lock, because the
 * lock entry only repeats what the dependency tree already pins.
 */
export function classifyDeclaredBy(options: {
  name: string;
  sourceType: string | null;
  lockNames: ReadonlySet<string> | null;
}): DeclaredBy | undefined {
  if (options.sourceType === 'node_modules') return 'package';
  if (options.lockNames?.has(options.name)) return 'lock';
  return undefined;
}

/**
 * Where a scope's `skills-lock.json` sits in git, for the section header mark.
 * - `committed`: tracked and clean, so the pin is in HEAD
 * - `modified`: in HEAD, with a change in the worktree
 * - `untracked`: on disk, not added yet
 * - `ignored`: git will not take it, which is also what a project with no repo
 *   at all looks like
 * - `global`: the lock lives outside every repo
 */
export type LockState = 'committed' | 'modified' | 'untracked' | 'ignored' | 'global';

export interface SkillRow {
  id: string;
  name: string;
  path: string | null;
  scope: 'global' | 'project';
  projectPath: string | null;
  agents: string[];
  source: string | null;
  sourceUrl: string | null;
  sourceType: string | null;
  /**
   * Upstream's word for the lock entry, not for git: `tracked` means
   * `skills-lock.json` lists the skill, `untracked` that it does not, `modified`
   * that the files no longer hash to the pin, `missing` that the lock names it
   * and nothing is on disk. Git only ever speaks through `workspace` and
   * `gitCode`.
   */
  status: SkillStatus;
  layout: LayoutInfo;
  blurb: string | null;
  /** What declares the install: a package dependency or the lock. Absent means none. */
  declaredBy?: DeclaredBy;
  /**
   * Where the scope's `skills-lock.json` sits in git, for the section header
   * mark (E2). Absent means there is no lock to show.
   */
  lockState?: LockState;
  /**
   * Git's porcelain code for the lock file itself, printed as is in the section
   * detail. `null` when the lock is outside every repo, or absent.
   */
  lockCode: string | null;
  /**
   * The project's `skills-lock.json` exists in HEAD, so an update would rewrite
   * a pin someone committed. Global rows read a lock outside every repo (A1b).
   */
  lockInHead: boolean;
  /** How the path sits in the worktree. Global scope is always `unknown`. */
  workspace: WorkspaceState;
  /** Git's own porcelain code for the path, shown as is. See PathState.code. */
  gitCode: string | null;
}

export type UpdateState = 'outdated' | 'current';

export type ScopeFilter = { kind: 'all' } | { kind: 'global' } | { kind: 'project'; path: string };

export type AddStep = 'source' | 'skill' | 'agents' | 'scope';

export type Phase =
  | { type: 'browse' }
  | { type: 'filter'; before: string }
  | { type: 'confirm-remove' }
  | { type: 'confirm-update'; all: boolean }
  | { type: 'confirm-purge' }
  | { type: 'confirm-sync' }
  | { type: 'help' }
  | { type: 'log' }
  | { type: 'busy' }
  | { type: 'config'; index: number; draft: string | null }
  | { type: 'add'; step: AddStep; source: string; skill: string; agents: string; scopeIndex: number }
  | { type: 'consistency'; view: ConsistencyView }
  | { type: 'conflict'; view: ConsistencyView; index: number; diff: ConflictDiff | null; error: string | null }
  | { type: 'coverage'; view: CoverageView };

export type ConflictChoice = 'upstream' | 'local' | 'skip';

/** The one consistency plan page: promotes, conflicts and the user's dry-run choices (G12). */
export interface ConsistencyView {
  plan: ConsistencyPlan;
  scopeLabel: string;
  /** Promote keys the user left ticked. */
  include: string[];
  /** Conflict key to chosen side; absent means skip. */
  choices: Record<string, ConflictChoice>;
  index: number;
}

export interface ConflictDiff {
  leftLabel: string;
  rightLabel: string;
  rows: Array<{ left: string; right: string }>;
}

/** One agent row in the coverage checklist, with its state per selected skill (G16). */
export interface CoverageAgentState {
  agent: string;
  states: AgentEntryKind[];
}

export interface CoverageView {
  skills: SkillRow[];
  agents: CoverageAgentState[];
  desired: string[];
  index: number;
}

export interface ScanProgress {
  label: string;
  completed: number;
  total: number;
  current: string;
  found: number;
}

export interface CheckState {
  /** True while `npx skills check` is still walking the targets. */
  running: boolean;
}

export interface AppModel {
  phase: Phase;
  configPath: string;
  globs: string[];
  projects: string[];
  discoverNotes: string[];
  skills: SkillRow[];
  scope: ScopeFilter;
  query: string;
  selected: number;
  notice: string;
  logText: string;
  updates: Record<string, UpdateState>;
  scan: ScanProgress | null;
  /** Untracked leftover directories awaiting purge confirmations (queue). */
  leftover: SkillRow[];
  /** Ids of skills marked for batch remove. */
  marked: string[];
  /** Live progress while `npx skills check` walks the scope targets. */
  check: CheckState | null;
}

export interface RefreshResult {
  globs: string[];
  projects: string[];
  notes: string[];
  skills: SkillRow[];
  errors: string[];
  log: string;
  aborted: boolean;
}

export function skillId(scope: 'global' | 'project', projectPath: string | null, name: string): string {
  return `${scope}\0${projectPath ?? ''}\0${name}`;
}

export function initialModel(configPath: string): AppModel {
  return {
    // The list is the first screen: it fills in as directories land.
    phase: { type: 'browse' },
    configPath,
    globs: [],
    projects: [],
    discoverNotes: [],
    skills: [],
    scope: { kind: 'all' },
    query: '',
    selected: 0,
    notice: 'Scanning…',
    logText: '',
    updates: {},
    scan: { label: 'Finding projects', completed: 0, total: 0, current: '', found: 0 },
    leftover: [],
    marked: [],
    check: null,
  };
}

/**
 * Update needs an upstream, and it never rewrites a lock committed in HEAD:
 * a project row with a HEAD lock gets no update entry (A1, A3).
 */
export function updateBlocker(skill: SkillRow): 'no-source' | 'lock-in-head' | null {
  if (!skill.source) return 'no-source';
  if (skill.scope !== 'global' && skill.lockInHead) return 'lock-in-head';
  return null;
}

/**
 * Only a missing source stops an update (B3). A lock in HEAD does not: it makes
 * the update ask first, because `skills update` rewrites a file git tracks.
 */
export function isUpdatable(skill: SkillRow): boolean {
  return updateBlocker(skill) !== 'no-source';
}

/** An update of this row rewrites a `skills-lock.json` that HEAD already has. */
export function rewritesLock(skill: SkillRow): boolean {
  return updateBlocker(skill) === 'lock-in-head';
}

export function scopeKey(scope: ScopeFilter): string {
  switch (scope.kind) {
    case 'all':
      return 'all';
    case 'global':
      return 'global';
    case 'project':
      return `project:${scope.path}`;
    default: {
      const unreachable: never = scope;
      return unreachable;
    }
  }
}

export function matchesScope(skill: SkillRow, scope: ScopeFilter): boolean {
  switch (scope.kind) {
    case 'all':
      return true;
    case 'global':
      return skill.scope === 'global';
    case 'project':
      return skill.scope === 'project' && skill.projectPath === scope.path;
    default: {
      const unreachable: never = scope;
      return unreachable;
    }
  }
}

export function visibleSkills(model: Pick<AppModel, 'skills' | 'scope' | 'query'>): SkillRow[] {
  const query = model.query.trim().toLowerCase();
  return model.skills.filter((skill) => {
    if (!matchesScope(skill, model.scope)) return false;
    if (!query) return true;
    const haystack = [skill.name, skill.source ?? '', skill.projectPath ?? '', skill.scope].join('\n').toLowerCase();
    return haystack.includes(query);
  });
}

export function selectedSkill(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'selected'>): SkillRow | null {
  return selectedSkills(model)[0] ?? null;
}

/** Every skill the cursor points at: one row, or a whole section header. */
export function selectedSkills(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'selected'>): SkillRow[] {
  const entries = listEntries(model);
  const entry = entries[model.selected];
  if (!entry) return [];
  if (entry.kind === 'skill') return [entry.skill];
  const group: SkillRow[] = [];
  for (let index = model.selected + 1; index < entries.length; index += 1) {
    const next = entries[index]!;
    if (next.kind === 'header') break;
    group.push(next.skill);
  }
  return group;
}

/** Rows the list shows, headers included, in cursor order. */
export function listEntries(model: Pick<AppModel, 'skills' | 'scope' | 'query'>): SkillListEntry[] {
  return groupSkills(visibleSkills(model));
}

/** The cursor target, which may be a section header rather than a skill. */
export function selectedEntry(
  model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'selected'>,
): SkillListEntry | null {
  return listEntries(model)[model.selected] ?? null;
}

export function clampSelection(model: AppModel): AppModel {
  const count = listEntries(model).length;
  if (count === 0) return { ...model, selected: 0 };
  return { ...model, selected: Math.max(0, Math.min(model.selected, count - 1)) };
}

export function scopeStillValid(scope: ScopeFilter, projects: readonly string[]): boolean {
  switch (scope.kind) {
    case 'all':
    case 'global':
      return true;
    case 'project':
      return projects.includes(scope.path);
    default: {
      const unreachable: never = scope;
      return unreachable;
    }
  }
}

/**
 * `hasGlobal` keeps a run without the global scope from cycling into an empty
 * list: the cycle only visits directories this run actually read.
 */
export function cycleScope(
  current: ScopeFilter,
  projects: readonly string[],
  direction: 1 | -1,
  hasGlobal = true,
): ScopeFilter {
  const order: ScopeFilter[] = [
    { kind: 'all' },
    ...(hasGlobal ? [{ kind: 'global' as const }] : []),
    ...projects.map((path) => ({ kind: 'project' as const, path })),
  ];
  const currentKey = scopeKey(current);
  let index = order.findIndex((item) => scopeKey(item) === currentKey);
  if (index < 0) index = 0;
  const next = (index + direction + order.length) % order.length;
  return order[next] ?? { kind: 'all' };
}

export function compareSkills(a: SkillRow, b: SkillRow): number {
  if (a.scope !== b.scope) return a.scope === 'global' ? -1 : 1;
  const project = (a.projectPath ?? '').localeCompare(b.projectPath ?? '');
  if (project !== 0) return project;
  return a.name.localeCompare(b.name);
}

/**
 * The `selected` index that points at a skill row. `selected` indexes the drawn
 * list, which carries a section header per scope, so a plain array position
 * would land the cursor on the wrong row.
 */
export function entryIndexOf(
  model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'leftover'>,
  id: string,
): number {
  return listEntries(model).findIndex((entry) => entry.kind === 'skill' && entry.skill.id === id);
}

export function withRefresh(model: AppModel, data: RefreshResult): AppModel {
  if (data.aborted) return model;
  const previous = selectedSkill(model);
  const scope: ScopeFilter = scopeStillValid(model.scope, data.projects) ? model.scope : { kind: 'all' };
  let next: AppModel = {
    ...model,
    phase: { type: 'browse' },
    globs: data.globs,
    projects: data.projects,
    discoverNotes: data.notes,
    skills: data.skills,
    scope,
    // A check started during the scan is still out; keep its answers and state.
    updates: pruneUpdates(data.skills, model.updates),
    scan: null,
    leftover: [],
    marked: [],
    check: model.check,
    logText: data.log || model.logText,
    notice: refreshNotice(data),
  };
  next = clampSelection(next);
  if (previous) {
    const index = entryIndexOf(next, previous.id);
    if (index >= 0) next = { ...next, selected: index };
  }
  return next;
}

function refreshNotice(data: RefreshResult): string {
  const count = `${data.skills.length} skill${data.skills.length === 1 ? '' : 's'}`;
  if (data.errors.length > 0) {
    return `${count} · ${data.errors.length} error${data.errors.length === 1 ? '' : 's'} — l for log`;
  }
  const note = data.notes.find((item) => !item.startsWith('Created '));
  if (note) return `${count} · ${note}`;
  return count;
}

/**
 * A row a running check has not answered yet. The list spins in its update
 * gutter for exactly these rows, so an empty answer never reads as "current".
 */
export function checkPending(model: Pick<AppModel, 'check' | 'updates'>, skill: SkillRow): boolean {
  if (model.check?.running !== true) return false;
  if (skill.source === null) return false;
  return model.updates[skill.id] === undefined;
}

/** Does this row belong to the directory a check target names? */
export function inCheckScope(
  skill: SkillRow,
  target: { global: boolean; projectPath: string | null },
): boolean {
  return target.global
    ? skill.scope === 'global'
    : skill.scope === 'project' && skill.projectPath === target.projectPath;
}

/** The rows a sweep will ask upstream about: in one of its scopes, with a source. */
export function checkableRows(
  skills: readonly SkillRow[],
  targets: readonly { global: boolean; projectPath: string | null }[],
): SkillRow[] {
  return skills.filter(
    (skill) => isUpdatable(skill) && targets.some((target) => inCheckScope(skill, target)),
  );
}

/**
 * Drop the answers a new sweep is about to replace, so its rows spin again
 * instead of showing last run's arrows while the question is back in the air.
 */
export function clearCheck(
  skills: readonly SkillRow[],
  updates: Record<string, UpdateState>,
  targets: readonly { global: boolean; projectPath: string | null }[],
): Record<string, UpdateState> {
  const next = { ...updates };
  for (const skill of checkableRows(skills, targets)) delete next[skill.id];
  return next;
}

/**
 * One `↑ name has an update` line has landed: that row has its answer now and
 * drops its spinner, while the rows behind it keep waiting. Upstream reports
 * per source, not per directory, so this is what makes arrows appear in waves.
 */
export function markOutdated(
  skills: readonly SkillRow[],
  updates: Record<string, UpdateState>,
  target: { global: boolean; projectPath: string | null; names?: string[] },
  names: readonly string[],
): Record<string, UpdateState> {
  const next = { ...updates };
  const hit = new Set(names);
  const only = target.names && target.names.length > 0 ? new Set(target.names) : null;
  for (const skill of skills) {
    if (!isUpdatable(skill) || !inCheckScope(skill, target)) continue;
    if (only && !only.has(skill.name)) continue;
    if (hit.has(skill.name)) next[skill.id] = 'outdated';
  }
  return next;
}

/** Rows a sweep still owes an answer: they are the ones that spin. */
export function pendingCheckCount(
  skills: readonly SkillRow[],
  updates: Record<string, UpdateState>,
  targets: readonly { global: boolean; projectPath: string | null }[],
): number {
  return checkableRows(skills, targets).filter((skill) => updates[skill.id] === undefined).length;
}

/**
 * A refresh replaces the rows, so an answer for a row that is gone has nowhere
 * to land. Answers for rows that are still there survive: the check may still
 * be running while the scan lands.
 */
export function pruneUpdates(
  skills: readonly SkillRow[],
  updates: Record<string, UpdateState>,
): Record<string, UpdateState> {
  const ids = new Set(skills.map((skill) => skill.id));
  const next: Record<string, UpdateState> = {};
  for (const [id, state] of Object.entries(updates)) {
    if (ids.has(id)) next[id] = state;
  }
  return next;
}

export function applyCheck(
  skills: readonly SkillRow[],
  updates: Record<string, UpdateState>,
  target: { global: boolean; projectPath: string | null; names?: string[] },
  outdated: readonly string[],
): Record<string, UpdateState> {
  const next = { ...updates };
  const outdatedNames = new Set(outdated);
  const only = target.names && target.names.length > 0 ? new Set(target.names) : null;
  for (const skill of skills) {
    if (!inCheckScope(skill, target) || !isUpdatable(skill)) continue;
    if (only && !only.has(skill.name)) continue;
    next[skill.id] = outdatedNames.has(skill.name) ? 'outdated' : 'current';
  }
  return next;
}

export function scrollStart(selected: number, count: number, height: number): number {
  if (count <= height || height <= 0) return 0;
  const half = Math.floor(height / 2);
  return Math.max(0, Math.min(selected - half, count - height));
}
