import { cp, lstat, mkdir, readFile, rename, rm, symlink } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { sameRealPath, type ConsistencyPlan } from './consistency.js';
import type { ConflictDiff, ConsistencyView } from './model.js';

export type ConsistencyAction =
  | { kind: 'promote'; skillName: string; from: string; to: string }
  | {
      kind: 'conflict';
      skillName: string;
      resolution: 'upstream' | 'local';
      agentPath: string;
      canonicalPath: string;
    };

export interface ConsistencyApplyResult {
  notice: string;
  log: string;
  errors: string[];
}

async function pathInfo(path: string) {
  try {
    return await lstat(path);
  } catch {
    return null;
  }
}

async function movePath(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await cp(from, to, { recursive: true, errorOnExist: true });
    await rm(from, { recursive: true, force: false });
  }
}

async function linkTo(agentPath: string, target: string): Promise<void> {
  await mkdir(dirname(agentPath), { recursive: true });
  await symlink(relative(dirname(agentPath), target), agentPath);
}

/**
 * The user's explicit consistency choices (G8, G12, G17). Promotes move a real
 * agent copy into the canonical store and leave a link behind. A conflict can
 * keep the canonical (upstream) copy or replace it with the agent copy; nothing
 * happens without the user picking a side.
 */
export async function applyConsistency(
  plan: ConsistencyPlan,
  view: ConsistencyView,
): Promise<ConsistencyApplyResult> {
  const actions: ConsistencyAction[] = [];
  for (const step of plan.promotes) {
    if (!view.include.includes(`${step.skill.id}\0${step.from}`)) continue;
    actions.push({ kind: 'promote', skillName: step.skill.name, from: step.from, to: step.to });
  }
  for (const step of plan.conflicts) {
    const choice = view.choices[`${step.skill.id}\0${step.agentPath}`];
    if (choice === 'upstream' && !step.hasSource) continue;
    if (choice !== 'upstream' && choice !== 'local') continue;
    actions.push({
      kind: 'conflict',
      skillName: step.skill.name,
      resolution: choice,
      agentPath: step.agentPath,
      canonicalPath: step.canonicalPath,
    });
  }

  const errors: string[] = [];
  const log: string[] = [];
  for (const action of actions) {
    try {
      if (action.kind === 'promote') {
        const source = await pathInfo(action.from);
        const target = await pathInfo(action.to);
        if (!source?.isDirectory() || source.isSymbolicLink()) {
          errors.push(`${action.skillName}: ${action.from} is not a real directory`);
          continue;
        }
        if (target) {
          errors.push(`${action.skillName}: ${action.to} already exists`);
          continue;
        }
        await movePath(action.from, action.to);
        await linkTo(action.from, action.to);
        log.push(`promoted ${action.from} -> ${action.to}`);
        continue;
      }

      const agent = await pathInfo(action.agentPath);
      const canonical = await pathInfo(action.canonicalPath);
      if (!agent?.isDirectory() || agent.isSymbolicLink()) {
        errors.push(`${action.skillName}: ${action.agentPath} is not a real directory`);
        continue;
      }
      if (action.resolution === 'upstream') {
        if (!canonical) {
          errors.push(`${action.skillName}: canonical copy ${action.canonicalPath} is missing`);
          continue;
        }
        if (await sameRealPath(action.agentPath, action.canonicalPath)) {
          errors.push(`${action.skillName}: agent path is the canonical path`);
          continue;
        }
        await rm(action.agentPath, { recursive: true, force: false });
        await linkTo(action.agentPath, action.canonicalPath);
        log.push(`kept upstream for ${action.skillName}: ${action.agentPath} -> ${action.canonicalPath}`);
        continue;
      }

      if (!canonical?.isDirectory() || canonical.isSymbolicLink()) {
        errors.push(`${action.skillName}: canonical copy is not a real directory, choose upstream or skip`);
        continue;
      }
      if (await sameRealPath(action.agentPath, action.canonicalPath)) {
        errors.push(`${action.skillName}: agent path is the canonical path`);
        continue;
      }
      await rm(action.canonicalPath, { recursive: true, force: false });
      await movePath(action.agentPath, action.canonicalPath);
      await linkTo(action.agentPath, action.canonicalPath);
      log.push(`kept local for ${action.skillName}: ${action.agentPath} -> ${action.canonicalPath}`);
    } catch (error) {
      errors.push(`${action.skillName}: ${error instanceof Error ? error.message : 'plan step failed'}`);
    }
  }

  const count = actions.length;
  const notice =
    errors.length > 0
      ? `Consistency: ${count} step${count === 1 ? '' : 's'}, ${errors.length} error${errors.length === 1 ? '' : 's'}`
      : count === 0
        ? 'Consistency: nothing chosen'
        : `Consistency: ${count} step${count === 1 ? '' : 's'} applied`;
  return { notice, log: log.join('\n'), errors };
}

/** Side-by-side SKILL.md bodies for a conflict, the view the user picks a side from (G17). */
export async function readConflictDiff(
  agentPath: string,
  canonicalPath: string,
): Promise<ConflictDiff> {
  const left = await readBody(canonicalPath);
  const right = await readBody(agentPath);
  const leftLines = left.text.split('\n');
  const rightLines = right.text.split('\n');
  const count = Math.max(leftLines.length, rightLines.length);
  const rows: Array<{ left: string; right: string }> = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({ left: leftLines[index] ?? '', right: rightLines[index] ?? '' });
  }
  if (!left.ok) rows.unshift({ left: `(cannot read: ${left.text})`, right: '' });
  if (!right.ok) rows.unshift({ left: '', right: `(cannot read: ${right.text})` });
  return {
    leftLabel: `canonical · ${basename(canonicalPath)}`,
    rightLabel: `local · ${basename(agentPath)}`,
    rows,
  };
}

async function readBody(path: string): Promise<{ ok: boolean; text: string }> {
  try {
    return { ok: true, text: await readFile(join(path, 'SKILL.md'), 'utf8') };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : 'missing SKILL.md' };
  }
}
