import type { ScopeTarget } from './commands.js';
import { isUpdatable, type AppModel, visibleSkills, type SkillRow } from './model.js';

/** Marked rows, or all rows when nothing is marked. */
function activeRows(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'marked'>): SkillRow[] {
  const visible = visibleSkills(model);
  if (!model.marked || model.marked.length === 0) return visible;
  const marked = new Set(model.marked);
  const picked = visible.filter((row) => marked.has(row.id));
  return picked.length > 0 ? picked : visible;
}

/** `npx skills check` writes nothing, so no update rule may hide a scope from it. */
export function checkTargets(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'marked'>): ScopeTarget[] {
  const rows = activeRows(model);
  if (model.scope.kind === 'global') return [{ global: true, projectPath: null }];
  if (model.scope.kind === 'project') return [{ global: false, projectPath: model.scope.path }];

  const targets = new Map<string, ScopeTarget>();
  for (const skill of rows) {
    if (skill.scope === 'global') {
      targets.set('global', { global: true, projectPath: null });
      continue;
    }
    if (skill.projectPath) {
      targets.set(skill.projectPath, { global: false, projectPath: skill.projectPath });
    }
  }
  return [...targets.values()];
}

/**
 * The rows a bulk update will touch, following the same rules as
 * `updateAllTargets`, so the caller can warn about a lock rewrite first.
 */
export function updateAllRows(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'marked'>): SkillRow[] {
  const rows = activeRows(model);
  if (rows.length < model.skills.length) return rows.filter(isUpdatable);
  if (model.query.trim()) return visibleSkills(model).filter(isUpdatable);
  const scope = model.scope;
  if (scope.kind === 'global') return rows.filter((row) => row.scope === 'global' && isUpdatable(row));
  if (scope.kind === 'project') {
    return rows.filter((row) => row.scope === 'project' && row.projectPath === scope.path && isUpdatable(row));
  }
  return model.skills.filter(isUpdatable);
}

export function updateAllTargets(model: Pick<AppModel, 'skills' | 'scope' | 'query' | 'marked'>): ScopeTarget[] {
  const rows = activeRows(model);
  if (rows.length < model.skills.length) {
    const grouped = new Map<string, ScopeTarget>();
    for (const skill of rows) {
      if (!isUpdatable(skill)) continue;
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
    return [...grouped.values()];
  }

  const query = model.query.trim();
  if (query) {
    const grouped = new Map<string, ScopeTarget>();
    for (const skill of visibleSkills(model)) {
      if (!isUpdatable(skill)) continue;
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
    return [...grouped.values()];
  }

  if (model.scope.kind === 'global') {
    return rows.some((row) => isUpdatable(row)) ? [{ global: true, projectPath: null }] : [];
  }
  if (model.scope.kind === 'project') {
    const path = model.scope.path;
    const updatable = rows.some(
      (row) => row.scope === 'project' && row.projectPath === path && isUpdatable(row),
    );
    return updatable ? [{ global: false, projectPath: path }] : [];
  }

  const targets: ScopeTarget[] = [];
  if (model.skills.some((skill) => skill.scope === 'global' && isUpdatable(skill))) {
    targets.push({ global: true, projectPath: null });
  }
  const projects = new Set<string>();
  for (const skill of model.skills) {
    if (skill.scope === 'project' && skill.projectPath && isUpdatable(skill)) projects.add(skill.projectPath);
  }
  for (const projectPath of projects) targets.push({ global: false, projectPath });
  return targets;
}

export function scopeChoices(projects: readonly string[]): Array<{ kind: 'global' } | { kind: 'project'; path: string }> {
  return [{ kind: 'global' }, ...projects.map((path) => ({ kind: 'project' as const, path }))];
}

export function projectCwd(target: { global: boolean; projectPath: string | null }, home: string): string {
  if (target.global) return home;
  if (!target.projectPath) return home;
  return target.projectPath;
}
