import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildListArgs } from './commands.js';
import { skillsFromListResult } from './load.js';
import { projectDeclaresSkills, readSkillsNpmRecursive } from './packages.js';
import type { ScopeTarget } from './commands.js';
import { formatCommandLine, runSkills, type SkillsResult } from './skills-cli.js';
import type { SkillRow } from './model.js';

export interface SyncOutcome {
  skills: SkillRow[];
  notice: string;
  log: string;
  synced: boolean;
}

const LOCK_FILE = 'skills-lock.json';

/** Entries in the project lock as it stands on disk, committed or not. */
async function lockEntryCount(cwd: string): Promise<number> {
  try {
    const raw = JSON.parse(await readFile(join(cwd, LOCK_FILE), 'utf8')) as {
      skills?: Record<string, unknown>;
    };
    return Object.keys(raw.skills ?? {}).length;
  } catch {
    return 0;
  }
}

/**
 * The commands that make the disk match what a scope declares (C4).
 * `experimental_install` restores the entries the lock pins and never removes
 * anything; `experimental_sync` installs what dependencies ship and drops the
 * sync-installed entries no dependency provides any more. A lock and a set of
 * dependencies can both want work, so both commands can run.
 */
export async function syncCommands(cwd: string, global: boolean): Promise<string[][]> {
  if (global) return [['experimental_install', '--json', '-y', '-g']];
  const commands: string[][] = [];
  if ((await lockEntryCount(cwd)) > 0) commands.push(['experimental_install', '--json', '-y', '-p']);
  if (await projectDeclaresSkills(cwd)) {
    const args = ['experimental_sync', '--json', '-y'];
    // Upstream only scans workspace packages when asked; the config is where
    // the project already says so, so skilly follows it instead of guessing.
    if (await readSkillsNpmRecursive(cwd)) args.push('-r');
    commands.push(args);
  }
  return commands;
}

/**
 * Sync a scope with what it declares, then relist it:
 * 1. the commands `syncCommands` picked, in order
 * 2. skills list --json to return the fresh scope rows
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

  const commands = await syncCommands(cwd, target.global);
  if (commands.length === 0) {
    return { error: 'nothing declares skills here: no skills-lock.json and no dependency ships one' };
  }

  const log: string[] = [];
  for (const installArgs of commands) {
    log.push(`$ ${formatCommandLine(installArgs, cwd)}`);
    const installed = await invoke(installArgs, cwd, signal);
    if (installed.aborted) return { error: 'aborted' };
    if (installed.timedOut) return { error: 'install timed out' };
    if (installed.code !== 0) {
      const subcommand = installArgs[0] ?? 'skills';
      return {
        error: `${subcommand} failed: ${firstLine(installed.stderr) || `exit ${installed.code}`}`,
      };
    }
    const summary = firstLine(installed.stdout);
    if (summary) log.push(summary);
  }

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

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  );
}
