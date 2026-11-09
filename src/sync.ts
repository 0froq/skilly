import { spawn } from 'node:child_process';
import { buildListArgs } from './commands.js';
import { isSkillsNpmProject, skillsFromListResult } from './load.js';
import { readHeadLock } from './gitstate.js';
import type { ScopeTarget } from './commands.js';
import { formatCommandLine, runSkills, type SkillsResult } from './skills-cli.js';
import type { SkillRow } from './model.js';

export interface SyncOutcome {
  skills: SkillRow[];
  notice: string;
  log: string;
  synced: boolean;
}

/**
 * Sync a project with its HEAD skills-lock.json:
 * 1. git restore skills-lock.json (drops local lock edits)
 * 2. npx skills experimental_install (reinstalls missing entries, prunes local-only ones)
 * 3. skills list --json to return the fresh scope rows
 */
export async function performSync(input: {
  target: ScopeTarget;
  skills: readonly SkillRow[];
  home: string;
  signal?: AbortSignal;
  invoke?: (args: readonly string[], cwd: string, signal?: AbortSignal) => Promise<SkillsResult>;
}): Promise<SyncOutcome | { error: string }> {
  const { target, home, signal } = input;
  const invoke = input.invoke ?? ((args: readonly string[], dir: string, signal?: AbortSignal) =>
    runSkills(args, { cwd: dir, signal, timeoutMs: 180_000 }));
  const cwd = target.global ? home : (target.projectPath ?? home);
  const scope = { global: target.global, cwd };

  const skillsNpm = !target.global && (await isSkillsNpmProject(cwd));
  const headLock = target.global ? null : await readHeadLock(cwd);
  if (!target.global && !skillsNpm && headLock === null) {
    return { error: 'no skills-lock.json in HEAD — nothing to sync to' };
  }

  const log: string[] = [];
  if (!target.global && !skillsNpm) {
    const restored = await gitRestoreLock(cwd, signal);
    log.push(`$ git restore skills-lock.json  # cwd ${cwd}`);
    if (restored !== null) log.push(restored);
    if (restored && /fatal|error/i.test(restored)) {
      return { error: `git restore failed: ${restored.split('\n')[0]}` };
    }
  }

  const installArgs = skillsNpm
    ? ['experimental_sync', '--json', '-y']
    : ['experimental_install', '--json', '-y', target.global ? '-g' : '-p'];
  const subcommand = installArgs[0];
  log.push(`$ ${formatCommandLine(installArgs, cwd)}`);
  const installed = await invoke(installArgs, cwd, signal);
  if (installed.aborted) return { error: 'aborted' };
  if (installed.timedOut) return { error: 'install timed out' };
  if (installed.code !== 0) {
    return { error: `${subcommand} failed: ${firstLine(installed.stderr) || `exit ${installed.code}`}` };
  }
  const summary = firstLine(installed.stdout);
  if (summary) log.push(summary);

  const listed = await invoke(buildListArgs(target.global), cwd, signal);
  const result = await skillsFromListResult(scope, listed);
  if (result.error) return { error: `could not verify: ${result.error}` };
  return {
    skills: result.skills,
    notice: `Synced ${target.global ? 'global' : cwd}`,
    log: log.join('\n'),
    synced: true,
  };
}

function gitRestoreLock(cwd: string, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn('git', ['restore', 'skills-lock.json'], { cwd, signal });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('error', () => resolve('git failed to start'));
    child.on('close', (code) => resolve(code === 0 ? null : out.trim() || `exit ${code}`));
  });
}

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  );
}
