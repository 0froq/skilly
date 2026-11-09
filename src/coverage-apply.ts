import { lstat, mkdir, symlink, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { CoveragePlan } from './coverage.js';
import { skillDirectoryName } from './layout.js';
import type { SkillRow } from './model.js';

export interface CoverageApplyResult {
  created: string[];
  removed: string[];
  skipped: string[];
  errors: string[];
}

function scopeRoot(skill: SkillRow, home: string): string | null {
  if (skill.scope === 'global') return home;
  return skill.projectPath;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Apply a coverage plan: create the ticked links and unlink the unticked ones.
 * A remove never touches the canonical skill, and a create waits for a
 * promote when the canonical store has nothing for the skill (G16).
 */
export async function applyCoveragePlan(input: {
  skill: SkillRow;
  plan: CoveragePlan;
  home: string;
}): Promise<CoverageApplyResult> {
  const { skill, plan } = input;
  const result: CoverageApplyResult = { created: [], removed: [], skipped: [], errors: [] };
  const root = scopeRoot(skill, input.home);
  if (!root) {
    result.errors.push(`${skill.name}: no scope root`);
    return result;
  }
  const name = skillDirectoryName(skill.path, skill.name);
  const canonical = join(root, '.agents', 'skills', name);
  const canonicalExists = await exists(canonical);

  for (const create of plan.create) {
    if (!canonicalExists) {
      result.skipped.push(`${create.agent}: promote first — ${name} is not in ${canonical}`);
      continue;
    }
    if (await exists(create.path)) {
      result.skipped.push(`${create.agent}: path already exists`);
      continue;
    }
    try {
      await mkdir(dirname(create.path), { recursive: true });
      await symlink(create.target, create.path);
      result.created.push(create.path);
    } catch (error) {
      result.errors.push(`${create.agent}: ${error instanceof Error ? error.message : 'link failed'}`);
    }
  }

  for (const remove of plan.remove) {
    try {
      const info = await lstat(remove.path);
      if (!info.isSymbolicLink()) {
        result.skipped.push(`${remove.agent}: not a symlink, left in place`);
        continue;
      }
      if (resolve(remove.path) === resolve(canonical)) {
        result.skipped.push(`${remove.agent}: refuses to unlink the canonical skill`);
        continue;
      }
      await unlink(remove.path);
      result.removed.push(remove.path);
    } catch (error) {
      result.errors.push(`${remove.agent}: ${error instanceof Error ? error.message : 'unlink failed'}`);
    }
  }
  return result;
}
