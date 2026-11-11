import { homedir } from 'node:os';
import { validateAdd, type ScopeTarget } from './commands.js';
import { isDangerousGlob } from './discover.js';
import {
  clampSelection,
  cycleScope,
  isUpdatable,
  listEntries,
  rewritesLock,
  selectedSkill,
  selectedSkills,
  updateBlocker,
  type AddStep,
  type AppModel,
  type CoverageView,
  type ConsistencyView,
  type Phase,
  type SkillRow,
} from './model.js';
import { removalTargets } from './removal.js';
import { scopeChoices, updateAllRows } from './targets.js';
import { conflictKey, promoteKey } from './views.js';

export { removalTargets };

export interface KeyInfo {
  upArrow: boolean;
  downArrow: boolean;
  return: boolean;
  escape: boolean;
  ctrl: boolean;
  shift: boolean;
  tab: boolean;
  backspace: boolean;
  delete: boolean;
  pageDown: boolean;
  pageUp: boolean;
  home: boolean;
  end: boolean;
  meta: boolean;
}

export interface KeyPress {
  input: string;
  key: KeyInfo;
}

export type Effect =
  | { type: 'none' }
  | { type: 'quit' }
  | { type: 'refresh' }
  | { type: 'check' }
  | { type: 'update-one'; skill: SkillRow }
  | { type: 'update-many'; targets: ScopeTarget[] }
  | { type: 'update-all' }
  | { type: 'remove'; skills: SkillRow[] }
  | { type: 'purge'; skill: SkillRow }
  | { type: 'sync'; projectPath: string }
  | { type: 'add'; source: string; skill: string; agents: string; global: boolean; cwd: string }
  | { type: 'save-config'; globs: string[] }
  | { type: 'consistency-plan' }
  | { type: 'conflict-open'; view: ConsistencyView; index: number }
  | { type: 'consistency-apply'; view: ConsistencyView }
  | { type: 'coverage-open' }
  | { type: 'coverage-apply'; view: CoverageView };

export interface KeyResult {
  model: AppModel;
  effect: Effect;
}

const NONE: Effect = { type: 'none' };

const ADD_STEPS: readonly AddStep[] = ['source', 'skill', 'agents', 'scope'];

export function reduceKey(model: AppModel, press: KeyPress): KeyResult {
  switch (model.phase.type) {
    case 'busy':
      return lockedKey(model, press);
    case 'browse':
      return browseKey(model, press);
    case 'filter':
      return filterKey(model, press);
    case 'consistency':
      return consistencyPhaseKey(model, press);
    case 'conflict':
      return conflictPhaseKey(model, press);
    case 'coverage':
      return coveragePhaseKey(model, press);
    case 'confirm-remove':
    case 'confirm-purge':
    case 'confirm-sync':
    case 'confirm-update':
      return confirmKey(model, press);
    case 'help':
      return helpKey(model, press);
    case 'log':
      return logKey(model, press);
    case 'config':
      return configKey(model, press);
    case 'add':
      return addKey(model, press);
    default: {
      const unreachable: never = model.phase;
      return unreachable;
    }
  }
}

function lockedKey(model: AppModel, press: KeyPress): KeyResult {
  if (press.input === 'q' || (press.key.ctrl && press.input === 'c')) return quit(model);
  // Reading what the command printed is how you tell a slow install from a hung
  // one, and the keys below only change what is on screen, so both stay open.
  if (press.input === 'l') return openLog(model);
  return localKey(model, press) ?? none(model);
}

/**
 * Cursor moves, scope cycling, marks: everything that changes the picture and
 * nothing else. A running command keeps them.
 */
function localKey(model: AppModel, press: KeyPress): KeyResult | null {
  const { input, key } = press;
  if (key.upArrow || input === 'k') return move(model, -1);
  if (key.downArrow || input === 'j') return move(model, 1);
  if (key.pageUp || (key.ctrl && input === 'u')) return move(model, -10);
  if (key.pageDown || (key.ctrl && input === 'd')) return move(model, 10);
  if (key.home) return none({ ...model, selected: 0 });
  if (key.end) {
    const count = listEntries(model).length;
    return none({ ...model, selected: Math.max(0, count - 1) });
  }
  if (input === '\t' || key.tab) return cycle(model, key.shift ? -1 : 1);
  if (input === 'f') return cycle(model, 1);
  if (input === 'F') return cycle(model, -1);
  if (input === ' ') return toggleMark(model);
  if (key.escape && model.marked.length > 0) return none({ ...model, marked: [] });
  return null;
}

function browseKey(model: AppModel, press: KeyPress): KeyResult {
  const { input, key } = press;
  if (input === 'q' || (key.ctrl && input === 'c')) return quit(model);
  const local = localKey(model, press);
  if (local) return local;
  if (input === '/') return none({ ...model, phase: { type: 'filter', before: model.query } });
  if (input === 'r') return busy(model, 'Refreshing…', { type: 'refresh' });
  // The check keeps the list: every row spins in its gutter until its answer
  // lands, and the footer counts them.
  if (input === 'c') return { model: { ...model, notice: 'Checking…' }, effect: { type: 'check' } };
  if (input === 'p') return { model, effect: { type: 'consistency-plan' } };
  if (input === 'u') return startUpdateOne(model);
  if (input === 'U') return startUpdateAll(model);
  if (input === ' ') return toggleMark(model);
  if (input === 'S') return startSync(model);
  if (input === 'd' || input === 'x') return startRemove(model);
  if (input === 'a') return startAdd(model);
  if (input === 'g') return none({ ...model, phase: { type: 'config', index: 0, draft: null } });
  if (input === 'v') return { model, effect: { type: 'coverage-open' } };
  if (input === 'l') return openLog(model);
  if (input === '?') return none({ ...model, phase: { type: 'help' } });
  return none(model);
}

function filterKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'filter') return none(model);
  if (press.key.escape) {
    return none(clampSelection({ ...model, query: model.phase.before, phase: { type: 'browse' } }));
  }
  if (press.key.return) return none(clampSelection({ ...model, phase: { type: 'browse' } }));
  if (press.key.backspace || press.key.delete) {
    return none(clampSelection({ ...model, query: model.query.slice(0, -1), selected: 0 }));
  }
  if (isText(press)) {
    return none(clampSelection({ ...model, query: model.query + press.input, selected: 0 }));
  }
  return none(model);
}

function confirmKey(model: AppModel, press: KeyPress): KeyResult {
  const phase = model.phase;
  const purge = phase.type === 'confirm-purge';
  const sync = phase.type === 'confirm-sync';
  const update = phase.type === 'confirm-update';
  const skill = purge ? model.leftover[0] : selectedSkill(model);
  if (press.input === 'y' || press.input === 'Y') {
    if (phase.type === 'confirm-update') {
      if (phase.all) return busy(model, 'Updating tracked skills…', { type: 'update-all' });
      const targets = updateTargets(model);
      if (targets.length === 0) return notice({ ...model, phase: { type: 'browse' } }, 'Nothing to update');
      return beginUpdate(model, targets);
    }
    if (!skill) return notice({ ...model, phase: { type: 'browse' }, leftover: [] }, 'No skill selected');
    if (purge) return busy(model, `Purging ${skill.name}…`, { type: 'purge', skill });
    if (sync) {
      if (!skill.projectPath) return notice({ ...model, phase: { type: 'browse' } }, 'No project selected');
      return busy(model, `Syncing ${skill.projectPath} with upstream lock…`, {
        type: 'sync',
        projectPath: skill.projectPath,
      });
    }
    const targets = removalTargets(model);
    if (targets.length === 0) return notice({ ...model, phase: { type: 'browse' } }, 'No skill selected');
    return busy(model, `Removing ${targets.length} skill${targets.length === 1 ? '' : 's'}…`, { type: 'remove', skills: targets });
  }
  if (press.input === 'n' || press.input === 'N' || press.key.escape || press.input === 'q') {
    let cancelled = 'Remove cancelled';
    if (purge) cancelled = 'Purge skipped — the copy is kept';
    else if (sync) cancelled = 'Sync cancelled';
    else if (update) cancelled = 'Update cancelled';
    return notice(
      { ...model, phase: { type: 'browse' }, leftover: purge ? model.leftover.slice(1) : model.leftover },
      cancelled,
    );
  }
  return none(model);
}

function helpKey(model: AppModel, press: KeyPress): KeyResult {
  if (press.input === 'q') return quit(model);
  if (press.key.escape || press.key.return || press.input === '?') {
    return none({ ...model, phase: { type: 'browse' } });
  }
  return none(model);
}

function consistencyPhaseKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'consistency') return none(model);
  const view = model.phase.view;
  if (press.input === 'q' || (press.key.ctrl && press.input === 'c')) return quit(model);
  if (press.key.escape) return none({ ...model, phase: { type: 'browse' }, check: null });
  const total = view.plan.promotes.length + view.plan.conflicts.length;
  if (press.input === 'j' || press.key.downArrow) {
    return none({ ...model, phase: { ...model.phase, view: { ...view, index: moveIndex(total, view.index, 1) } } });
  }
  if (press.input === 'k' || press.key.upArrow) {
    return none({ ...model, phase: { ...model.phase, view: { ...view, index: moveIndex(total, view.index, -1) } } });
  }
  if (press.input === ' ' && view.index < view.plan.promotes.length) {
    const step = view.plan.promotes[view.index];
    if (!step) return none(model);
    const key = promoteKey(step.skill, step.from);
    const include = view.include.includes(key)
      ? view.include.filter((item) => item !== key)
      : [...view.include, key];
    return none({ ...model, phase: { ...model.phase, view: { ...view, include } } });
  }
  if (press.key.return && view.index >= view.plan.promotes.length) {
    return {
      model,
      effect: { type: 'conflict-open', view, index: view.index - view.plan.promotes.length },
    };
  }
  if (press.input === 'a') return { model, effect: { type: 'consistency-apply', view } };
  return none(model);
}

function conflictPhaseKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'conflict') return none(model);
  const phase = model.phase;
  const step = phase.view.plan.conflicts[phase.index];
  if (press.input === 'q' || (press.key.ctrl && press.input === 'c')) return quit(model);
  if (!step || press.key.escape) return none({ ...model, phase: { type: 'consistency', view: phase.view } });
  const key = conflictKey(step.skill, step.agentPath);
  let choice: 'upstream' | 'local' | 'skip' | null = null;
  if (press.input === 'u' && step.hasSource) choice = 'upstream';
  if (press.input === 'l') choice = 'local';
  if (press.input === 's') choice = 'skip';
  if (!choice) return none(model);
  const view: ConsistencyView = { ...phase.view, choices: { ...phase.view.choices, [key]: choice } };
  return none({ ...model, phase: { type: 'consistency', view } });
}

function coveragePhaseKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'coverage') return none(model);
  const view = model.phase.view;
  if (press.input === 'q' || (press.key.ctrl && press.input === 'c')) return quit(model);
  if (press.key.escape) return none({ ...model, phase: { type: 'browse' } });
  if (press.input === 'j' || press.key.downArrow) {
    return none({ ...model, phase: { ...model.phase, view: { ...view, index: moveIndex(view.agents.length, view.index, 1) } } });
  }
  if (press.input === 'k' || press.key.upArrow) {
    return none({ ...model, phase: { ...model.phase, view: { ...view, index: moveIndex(view.agents.length, view.index, -1) } } });
  }
  if (press.input === ' ') {
    const agent = view.agents[view.index];
    if (!agent) return none(model);
    const desired = view.desired.includes(agent.agent)
      ? view.desired.filter((name) => name !== agent.agent)
      : [...view.desired, agent.agent];
    return none({ ...model, phase: { ...model.phase, view: { ...view, desired } } });
  }
  if (press.input === 'a') return { model, effect: { type: 'coverage-apply', view } };
  return none(model);
}

function logKey(model: AppModel, press: KeyPress): KeyResult {
  if (press.input === 'q') return quit(model);
  if (press.key.escape || press.key.return || press.input === 'l') {
    return none({ ...model, phase: { type: 'browse' } });
  }
  return none(model);
}

function configKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'config') return none(model);
  const phase = model.phase;
  if (phase.draft !== null) return configDraftKey(model, phase, press);
  if (press.key.escape || press.key.return) {
    return busy(model, 'Saving config…', { type: 'save-config', globs: [...model.globs] });
  }
  if (press.input === 'j' || press.key.downArrow) {
    return none({
      ...model,
      phase: { ...phase, index: moveIndex(model.globs.length, phase.index, 1) },
    });
  }
  if (press.input === 'k' || press.key.upArrow) {
    return none({
      ...model,
      phase: { ...phase, index: moveIndex(model.globs.length, phase.index, -1) },
    });
  }
  if (press.input === 'a') return none({ ...model, phase: { ...phase, draft: '' } });
  if (press.input === 'x') {
    if (model.globs.length === 0) return notice(model, 'No globs to delete');
    const globs = model.globs.filter((_, index) => index !== phase.index);
    const index = moveIndex(globs.length, phase.index, 0);
    return none({ ...model, globs, phase: { ...phase, index } });
  }
  return none(model);
}

function configDraftKey(model: AppModel, phase: Extract<Phase, { type: 'config' }>, press: KeyPress): KeyResult {
  const draft = phase.draft ?? '';
  if (press.key.escape) return none({ ...model, phase: { ...phase, draft: null } });
  if (press.key.return) {
    const next = draft.trim();
    if (!next) return none({ ...model, phase: { ...phase, draft: null } });
    if (isDangerousGlob(next)) return notice(model, 'Glob is too broad');
    if (model.globs.includes(next)) return notice(model, 'Glob already listed');
    const globs = [...model.globs, next];
    return none({ ...model, globs, phase: { type: 'config', index: globs.length - 1, draft: null } });
  }
  if (press.key.backspace || press.key.delete) {
    return none({ ...model, phase: { ...phase, draft: draft.slice(0, -1) } });
  }
  if (isText(press)) return none({ ...model, phase: { ...phase, draft: draft + press.input } });
  return none(model);
}

function addKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'add') return none(model);
  const phase = model.phase;
  if (press.input === 'q' && phase.step === 'scope') return quit(model);
  if (press.key.escape) return addBack(model);
  if (phase.step === 'scope') return addScopeKey(model, press);
  if (press.key.return) return addAdvance(model);
  if (press.key.backspace || press.key.delete) return none(patchAdd(model, { [phase.step]: textOf(phase).slice(0, -1) }));
  if (isText(press)) return none(patchAdd(model, { [phase.step]: textOf(phase) + press.input }));
  return none(model);
}

function addScopeKey(model: AppModel, press: KeyPress): KeyResult {
  if (model.phase.type !== 'add') return none(model);
  const choices = scopeChoices(model.projects);
  if (press.key.return) return finishAdd(model);
  if (press.input === 'j' || press.key.downArrow) {
    return none(patchAdd(model, { scopeIndex: moveIndex(choices.length, model.phase.scopeIndex, 1) }));
  }
  if (press.input === 'k' || press.key.upArrow) {
    return none(patchAdd(model, { scopeIndex: moveIndex(choices.length, model.phase.scopeIndex, -1) }));
  }
  return none(model);
}

function addAdvance(model: AppModel): KeyResult {
  if (model.phase.type !== 'add') return none(model);
  if (model.phase.step === 'source' && model.phase.source.trim().length === 0) {
    return notice(model, 'Source is required');
  }
  const order = ADD_STEPS;
  const index = order.indexOf(model.phase.step);
  const next = order[index + 1];
  if (!next) return finishAdd(model);
  return none(patchAdd(model, { step: next }));
}

function addBack(model: AppModel): KeyResult {
  if (model.phase.type !== 'add') return none(model);
  const index = ADD_STEPS.indexOf(model.phase.step);
  const prev = index > 0 ? ADD_STEPS[index - 1] : undefined;
  if (!prev) return notice({ ...model, phase: { type: 'browse' } }, 'Add cancelled');
  return none(patchAdd(model, { step: prev }));
}

function finishAdd(model: AppModel): KeyResult {
  if (model.phase.type !== 'add') return none(model);
  const problem = validateAdd(model.phase);
  if (problem) return notice(model, problem);
  const choice = scopeChoices(model.projects)[model.phase.scopeIndex] ?? { kind: 'global' as const };
  const global = choice.kind === 'global';
  const cwd = choice.kind === 'project' ? choice.path : homedir();
  return busy(model, 'Adding…', {
    type: 'add',
    source: model.phase.source.trim(),
    skill: model.phase.skill.trim() || '*',
    agents: model.phase.agents.trim() || '*',
    global,
    cwd,
  });
}

/** `u`: the marked rows, or the one under the cursor. A lock in HEAD asks first. */
function startUpdateOne(model: AppModel): KeyResult {
  const targets = updateTargets(model);
  if (targets.length === 0) return updateRefusal(model);
  if (targets.some(rewritesLock)) return none({ ...model, phase: { type: 'confirm-update', all: false } });
  return beginUpdate(model, targets);
}

/** `U`: everything in view. The same question when a lock in HEAD is in the way. */
function startUpdateAll(model: AppModel): KeyResult {
  if (updateAllRows(model).some(rewritesLock)) return none({ ...model, phase: { type: 'confirm-update', all: true } });
  return busy(model, 'Updating tracked skills…', { type: 'update-all' });
}

function updateRefusal(model: AppModel): KeyResult {
  const picked = updatePicked(model);
  const first = picked[0];
  if (!first) return notice(model, 'No skill selected');
  const subject = picked.length === 1 ? first.name : `These ${picked.length} skills`;
  const sourced = picked.filter((skill) => skill.source !== null);
  return notice(model, sourced.length === 0 ? `${subject} cannot be updated: no upstream source` : `${subject} cannot be updated`);
}

function beginUpdate(model: AppModel, targets: readonly SkillRow[]): KeyResult {
  if (targets.length === 1 && model.marked.length === 0) {
    return busy(model, `Updating ${targets[0]!.name}…`, { type: 'update-one', skill: targets[0]! });
  }
  const grouped = new Map<string, ScopeTarget>();
  for (const skill of targets) {
    const key = skill.scope === 'global' ? 'global' : (skill.projectPath ?? '');
    const existing = grouped.get(key);
    if (existing) {
      existing.names = [...(existing.names ?? []), skill.name];
      continue;
    }
    grouped.set(key, {
      global: skill.scope === 'global',
      projectPath: skill.scope === 'global' ? null : skill.projectPath,
      names: [skill.name],
    });
  }
  return busy(model, `Updating ${targets.length} skills…`, { type: 'update-many', targets: [...grouped.values()] });
}

function toggleMark(model: AppModel): KeyResult {
  const picked = selectedSkills(model);
  if (picked.length === 0) return none(model);
  const marked = new Set(model.marked);
  const allMarked = picked.every((skill) => marked.has(skill.id));
  for (const skill of picked) {
    if (allMarked) marked.delete(skill.id);
    else marked.add(skill.id);
  }
  const entries = listEntries(model);
  const onHeader = entries[model.selected]?.kind === 'header';
  // Marking a whole section jumps to the next one instead of its first skill.
  const ahead = onHeader
    ? entries.findIndex((entry, index) => index > model.selected && entry.kind === 'header')
    : model.selected + 1;
  const selected = ahead < 0 ? model.selected : Math.min(entries.length - 1, ahead);
  return none({ ...model, marked: [...marked], selected });
}

function startRemove(model: AppModel): KeyResult {
  const targets = removalTargets(model);
  if (targets.length === 0) return notice(model, 'No skill selected');
  return none({ ...model, phase: { type: 'confirm-remove' } });
}

/** Marked rows win over the cursor, exactly the rows update acts on. */
function updatePicked(model: AppModel): SkillRow[] {
  return model.marked.length === 0
    ? selectedSkills(model)
    : model.skills.filter((row) => model.marked.includes(row.id));
}

/** Selected rows gated by update eligibility alone (B3), not by remove eligibility. */
function updateTargets(model: AppModel): SkillRow[] {
  return updatePicked(model).filter(isUpdatable);
}

function startSync(model: AppModel): KeyResult {
  const skill = selectedSkill(model);
  if (!skill || skill.scope !== 'project' || !skill.projectPath) {
    return notice(model, 'Sync needs a project skill selected (global has no lock)');
  }
  return none({ ...model, phase: { type: 'confirm-sync' } });
}

function startAdd(model: AppModel): KeyResult {
  const choices = scopeChoices(model.projects);
  const scope = model.scope;
  let scopeIndex = 0;
  if (scope.kind === 'global') {
    scopeIndex = choices.findIndex((choice) => choice.kind === 'global');
  } else if (scope.kind === 'project') {
    const projectPath = scope.path;
    scopeIndex = choices.findIndex((choice) => choice.kind === 'project' && choice.path === projectPath);
  }
  if (scopeIndex < 0) scopeIndex = 0;
  return none({
    ...model,
    phase: { type: 'add', step: 'source', source: '', skill: '', agents: '', scopeIndex },
  });
}

function openLog(model: AppModel): KeyResult {
  if (!model.logText.trim()) return notice(model, 'No command output yet');
  return none({ ...model, phase: { type: 'log' } });
}

function cycle(model: AppModel, direction: 1 | -1): KeyResult {
  const scope = cycleScope(model.scope, model.projects, direction);
  return none(clampSelection({ ...model, scope, selected: 0 }));
}

function move(model: AppModel, delta: number): KeyResult {
  const count = listEntries(model).length;
  if (count === 0) return none(model);
  const selected = Math.max(0, Math.min(count - 1, model.selected + delta));
  return none({ ...model, selected });
}

function isText(press: KeyPress): boolean {
  if (press.key.ctrl || press.key.meta || press.key.escape || press.key.return || press.key.tab || press.key.backspace) {
    return false;
  }
  if (press.input.length === 0) return false;
  return [...press.input].every((char) => {
    const code = char.charCodeAt(0);
    return code >= 32 && code !== 127;
  });
}

function moveIndex(length: number, index: number, delta: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, index + delta));
}

function textOf(phase: Extract<Phase, { type: 'add' }>): string {
  switch (phase.step) {
    case 'source':
      return phase.source;
    case 'skill':
      return phase.skill;
    case 'agents':
      return phase.agents;
    case 'scope':
      return '';
    default: {
      const unreachable: never = phase.step;
      return unreachable;
    }
  }
}

function patchAdd(model: AppModel, patch: Partial<Extract<Phase, { type: 'add' }>>): AppModel {
  if (model.phase.type !== 'add') return model;
  return { ...model, phase: { ...model.phase, ...patch } };
}

function busy(model: AppModel, noticeText: string, effect: Effect): KeyResult {
  return { model: { ...model, phase: { type: 'busy' }, notice: noticeText, logText: '', scan: null }, effect };
}

function notice(model: AppModel, text: string): KeyResult {
  return { model: { ...model, notice: text }, effect: NONE };
}

function none(model: AppModel): KeyResult {
  return { model, effect: NONE };
}

function quit(model: AppModel): KeyResult {
  return { model, effect: { type: 'quit' } };
}

export function blankKey(): KeyInfo {
  return {
    upArrow: false,
    downArrow: false,
    return: false,
    escape: false,
    ctrl: false,
    shift: false,
    tab: false,
    backspace: false,
    delete: false,
    pageDown: false,
    pageUp: false,
    home: false,
    end: false,
    meta: false,
  };
}
