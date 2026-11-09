import { INSTALL_ROOTS, readProjectGit, runGit } from './gitstate.js';

/**
 * - `restore`: tracked file in the skill layer differs from HEAD, restored from HEAD
 * - `untracked`: local install git would pick up; preflight only reports it
 *
 * Anything outside the skill layer is not skilly's business and never appears.
 */
export type PreflightAction = 'restore' | 'untracked';

export interface PreflightFinding {
  /** Project-relative path. */
  path: string;
  /** Two-letter porcelain code. */
  code: string;
  action: PreflightAction;
}

export interface PreflightReport {
  projectPath: string;
  /** Null when HEAD carries no skills-lock.json. */
  headLock: number | null;
  findings: PreflightFinding[];
  /** Ignore patterns behind the untracked findings, for `skilly ignore --write`. */
  patterns: string[];
  clean: boolean;
}

export interface PreflightSkip {
  path: string;
  /** Plain reason it cannot be restored. */
  reason: string;
}

export interface PreflightFixResult {
  restored: string[];
  /** Tracked drift that cannot be restored because HEAD does not have the path. */
  skipped: PreflightSkip[];
  dryRun: boolean;
  error: string | null;
}

/** Read-only scan of the paths that belong to upstream rather than to the user. */
export async function runPreflight(
  projectPath: string,
  signal?: AbortSignal,
): Promise<PreflightReport | null> {
  const state = await readProjectGit(projectPath, signal);
  if (!state) return null;

  const findings: PreflightFinding[] = [];
  const patterns = new Set<string>();
  for (const entry of state.entries) {
    if (entry.code === '!!') continue;
    if (!ownsPath(entry.path)) continue;
    if (entry.code === '??') {
      const pattern = ignorePatternFor(entry.path, state.headLock === null);
      if (!pattern) continue;
      patterns.add(pattern);
      findings.push({ path: entry.path, code: entry.code, action: 'untracked' });
      continue;
    }
    findings.push({ path: entry.path, code: entry.code, action: 'restore' });
  }

  findings.sort((a, b) => a.path.localeCompare(b.path));
  return {
    projectPath,
    headLock: state.headLock === null ? null : state.headLock.size,
    findings,
    patterns: [...patterns],
    clean: findings.length === 0,
  };
}

/**
 * Restore tracked drift from HEAD. Nothing else: untracked installs are left
 * alone and `.git/info/exclude` is never written (C7).
 */
export async function fixPreflight(
  report: PreflightReport,
  options: { dryRun?: boolean; signal?: AbortSignal } = {},
): Promise<PreflightFixResult> {
  const dryRun = options.dryRun ?? false;
  const toRestore = report.findings.filter((item) => item.action === 'restore').map((item) => item.path);
  const inHead: string[] = [];
  const skipped: PreflightSkip[] = [];
  for (const path of toRestore) {
    const inHeadState = await pathInHead(report.projectPath, path, options.signal);
    if (inHeadState === 'present') {
      inHead.push(path);
      continue;
    }
    // Fail closed: only a path HEAD really holds is restored.
    skipped.push({
      path,
      reason:
        inHeadState === 'absent'
          ? 'not in HEAD (staged addition) — unstage or delete it'
          : 'could not read HEAD — commit the repository state first',
    });
  }
  if (inHead.length === 0) return { restored: [], skipped, dryRun, error: null };
  if (dryRun) return { restored: inHead, skipped, dryRun, error: null };

  const result = await runGit(
    report.projectPath,
    ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...inHead],
    options.signal,
  );
  if (!result.ok) {
    return { restored: [], skipped, dryRun, error: result.output.split('\n')[0] || 'git restore failed' };
  }
  return { restored: inHead, skipped, dryRun, error: null };
}

/** Whether HEAD holds a project-relative path, and whether HEAD is readable at all. */
async function pathInHead(projectPath: string, path: string, signal?: AbortSignal): Promise<'present' | 'absent' | 'unreadable'> {
  const head = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', 'HEAD'], signal);
  if (!head.ok) return 'unreadable';
  const entry = await runGit(projectPath, ['cat-file', '-e', `HEAD:./${path}`], signal);
  return entry.ok ? 'present' : 'absent';
}

function ignorePatternFor(path: string, headHasNoLock: boolean): string | null {
  if (path === 'skills-lock.json') return headHasNoLock ? 'skills-lock.json' : null;
  const root = INSTALL_ROOTS.find((item) => path === item || path.startsWith(item + '/'));
  return root ? root + '/' : null;
}

/** The only paths skilly claims: skill install directories and the lock file. */
function ownsPath(path: string): boolean {
  if (path === 'skills-lock.json') return true;
  return INSTALL_ROOTS.some((root) => path === root || path.startsWith(root + '/'));
}
