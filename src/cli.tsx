#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from 'ink';
import { findGitRoot } from './discover.js';
import { MOUSE_OFF, MOUSE_ON } from './mouse.js';
import { readVariantName, variantFile } from './termbg.js';
import { installDevReload } from './dev-reload.js';
import type { AppModel } from './model.js';
import { resolveConfigPath } from './config.js';
import { planExclude, applyExclude, type ExcludePlan } from './exclude.js';
import { readExcludePath } from './gitstate.js';
import { DEFAULT_HOOK_MODE, installHook, readHookMode, type HookMode } from './hook.js';
import { refreshAll } from './load.js';
import { fixPreflight, runPreflight, type PreflightFixResult, type PreflightReport } from './preflight.js';
import { renderTree } from './tree.js';
import { detectTheme } from './termbg.js';
import { shortenPath } from './text.js';

function readVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function printHelp(): void {
  console.log(`skilly — terminal UI for npx skills

Usage:
  skilly [--cwd <path>] [-g | --global] [--all] [--config <path>] [--dev]
  skilly tree [--config <path>] [--all] [-g]
  skilly preflight [path...] [--fix] [--dry-run] [--json]
  skilly ignore [path...] [--dry-run | --write]
  skilly hook [path...] [--strict | --warn] [--dry-run]
  skilly --help
  skilly --version

Commands:
  tree        Print every discovered skill as a tree.
  preflight   Report skill-layer paths that differ from HEAD, or that git
              would pick up. --fix restores the tracked ones from HEAD and
              nothing else: no exclude block, no untracked path touched.
  ignore      Write a local ignore block. Dry run by default; --write writes.
              Use .gitignore instead. This block goes into .git/info/exclude,
              which is local and untracked, so only this clone sees it. The
              block sits between skilly markers, so deleting it is clean.
  hook        Write .git/hooks/pre-commit from skilly. --strict exits non-zero
              when a staged path is skills-lock.json or under an install root.
              --warn prints a loud line and lets the commit through, which is
              the default when no mode is given. The mode is baked into the
              hook file; the hook only blocks, it never mutates anything.

Preflight reads git, not the skills CLI. It answers one question: what would
land in a commit that should not. Restores need --fix. Keeping an untracked
install out of a commit is .gitignore's job, or skilly ignore --write.

Scope:
  A bare skilly reads the repository you are standing in, and nothing else.
  It resolves upward: from repo/site it reads repo.
  -g, --global          add the global (home directory) scope
  --all                 the global scope plus every project project_globs
                        matches, instead of the current repository alone
  --cwd, -C <path>      run against that directory (chdir, then everything
                        else resolves from there)

Config:
  ~/.config/skilly/config.toml
  $XDG_CONFIG_HOME/skilly/config.toml
  SKILLY_CONFIG or --config

Backend:
  npx --yes skills
  Set SKILLY_SKILLS_BIN to a skills executable to skip npx.
  Installs use the default symlink mode. skilly never passes --copy.

Dev mode:
  --dev (or SKILLY_DEV=1) turns on shift+R: it re-imports every module under
  src/ from disk and remounts the app on the current state, so nothing rescans.
`);
}

interface Args {
  command: string | null;
  paths: string[];
  config: string | undefined;
  fix: boolean;
  dryRun: boolean;
  write: boolean;
  strict: boolean;
  warn: boolean;
  json: boolean;
  dev: boolean;
  global: boolean;
  all: boolean;
  cwd: string | undefined;
}

function parseArgs(argv: string[]): Args {
  const parsed: Args = {
    command: null,
    paths: [],
    config: undefined,
    fix: false,
    dryRun: false,
    write: false,
    strict: false,
    warn: false,
    json: false,
    dev: false,
    global: false,
    all: false,
    cwd: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }
    if (arg === '--version' || arg === '-v') {
      console.log(readVersion());
      process.exit(0);
    }
    if (arg === '--fix') {
      parsed.fix = true;
      continue;
    }
    if (arg === '--dry-run') {
      parsed.dryRun = true;
      continue;
    }
    if (arg === '--json') {
      parsed.json = true;
      continue;
    }
    if (arg === '--write') {
      parsed.write = true;
      continue;
    }
    if (arg === '--strict') {
      parsed.strict = true;
      continue;
    }
    if (arg === '--warn') {
      parsed.warn = true;
      continue;
    }
    if (arg === '--dev') {
      parsed.dev = true;
      continue;
    }
    if (arg === '--global' || arg === '-g') {
      parsed.global = true;
      continue;
    }
    if (arg === '--all') {
      parsed.all = true;
      continue;
    }
    if (arg === '--cwd' || arg === '-C') {
      const next = argv[index + 1];
      if (!next) {
        console.error(`skilly: ${arg} needs a directory`);
        process.exit(1);
      }
      parsed.cwd = next;
      index += 1;
      continue;
    }
    if (arg === '--config') {
      const next = argv[index + 1];
      if (!next) {
        console.error('skilly: --config needs a path');
        process.exit(1);
      }
      parsed.config = next;
      index += 1;
      continue;
    }
    if (!parsed.command && !arg.startsWith('-')) {
      parsed.command = arg;
      continue;
    }
    if (!arg.startsWith('-')) {
      parsed.paths.push(arg);
      continue;
    }
    console.error(`skilly: unknown argument ${arg}`);
    printHelp();
    process.exit(1);
  }
  return parsed;
}

const args = parseArgs(process.argv.slice(2));

// `--cwd` is the compatibility flag: it puts the process where the rest of skilly
// already assumes it runs, so project reads, git and the skills CLI agree.
if (args.cwd) {
  try {
    process.chdir(resolve(args.cwd));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`skilly: ${message}`);
    process.exit(1);
  }
}

// Standing in `repo/site` is still standing in `repo`, so the project scope is
// the checkout, not the subdirectory. Outside a work tree this changes nothing.
const repoRoot = await findGitRoot(process.cwd());
if (repoRoot !== process.cwd()) process.chdir(repoRoot);

/** `--all` is the whole sweep, so it includes the global scope. */
const scopes = { global: args.global || args.all, all: args.all, cwd: process.cwd() };

if (args.command === 'tree') {
  const result = await refreshAll(resolveConfigPath(args.config), {}, scopes);
  for (const note of result.notes) console.error(`note: ${note}`);
  for (const error of result.errors) console.error(`error: ${error}`);
  console.log(renderTree(result.skills));
  process.exit(result.aborted || result.errors.length > 0 ? 1 : 0);
}

if (args.command === 'preflight' || args.command === 'ignore') {
  const targets = (args.paths.length > 0 ? args.paths : [process.cwd()]).map((path) => resolve(path));
  const ignoreOnly = args.command === 'ignore';
  const write = args.write && !args.dryRun;
  const reports: PreflightReport[] = [];
  let failed = false;

  if (ignoreOnly && args.write && args.dryRun) {
    console.error('skilly: --write and --dry-run are mutually exclusive');
    process.exit(1);
  }

  for (const target of targets) {
    const report = await runPreflight(target);
    if (!report) {
      console.error(`skilly: ${shortenPath(target)} is not a git worktree`);
      failed = true;
      continue;
    }
    if (ignoreOnly) {
      const plan = await planExclude(await readExcludePath(target), report.patterns);
      if (write) {
        const written = await applyExclude(plan);
        if (!written.ok && written.error) {
          console.error(`skilly: ${written.error}`);
          failed = true;
        }
      }
      if (!args.json) printIgnore(report, plan, write);
      const after = write ? await runPreflight(target) : report;
      if (after) reports.push(after);
      continue;
    }
    if (args.fix) {
      const fixed = await fixPreflight(report, { dryRun: args.dryRun });
      if (fixed.error) {
        console.error(`skilly: ${fixed.error}`);
        failed = true;
      }
      if (!args.json) printFix(report, fixed, args.dryRun);
      const after = args.dryRun ? report : await runPreflight(target);
      if (after) reports.push(after);
      continue;
    }
    reports.push(report);
    if (!args.json) printReport(report);
  }

  if (args.json) console.log(JSON.stringify(reports, null, 2));
  const readOnly = !args.fix && !ignoreOnly;
  const dirty = reports.some((report) => !report.clean);
  process.exit(failed || (readOnly && dirty) ? 1 : 0);
}

if (args.command === 'hook') {
  if (args.strict && args.warn) {
    console.error('skilly: --strict and --warn are mutually exclusive');
    process.exit(1);
  }
  const requested: HookMode | null = args.strict ? 'strict' : args.warn ? 'warn' : null;
  const targets = (args.paths.length > 0 ? args.paths : [process.cwd()]).map((path) => resolve(path));
  let failed = false;

  for (const target of targets) {
    const baked = await readHookMode(target);
    const mode = requested ?? baked ?? DEFAULT_HOOK_MODE;
    const result = await installHook(target, mode, { dryRun: args.dryRun });
    if (result.error) {
      console.error(`skilly: ${shortenPath(target)}: ${result.error}`);
      failed = true;
      continue;
    }
    if (args.dryRun) {
      console.log(`# ${shortenPath(result.file ?? target)}  (mode: ${mode})`);
      console.log(result.script);
      continue;
    }
    const note =
      requested !== null
        ? 'selected'
        : baked === null
          ? 'default; pass --strict to block a commit'
          : 'already baked in';
    console.log(`${shortenPath(target)}  ${shortenPath(result.file ?? '')}  mode ${mode} (${note})`);
  }

  process.exit(failed ? 1 : 0);
}

if (!process.stdout.isTTY) {
  console.error('skilly is a terminal UI. Run it in an interactive terminal.');
  process.exit(1);
}

const dev = args.dev || process.env.SKILLY_DEV === '1';
const configPath = resolveConfigPath(args.config);
const version = readVersion();

// The palette depends on the terminal background, and `theme.ts` picks it at
// import time, so ask before the app module loads. Anything that is not an
// explicit answer (`auto`, a typo) asks the terminal instead.
const askedTheme = process.env.SKILLY_THEME;
if (askedTheme !== 'light' && askedTheme !== 'dark') process.env.SKILLY_THEME = await detectTheme();

// The skin file is named after the variant (`lig-light-paper.fzfrc`), so hand
// `theme.ts` the full name, not just the side of the fence.
process.env.SKILLY_VARIANT =
  askedTheme === 'light' || askedTheme === 'dark'
    ? `${askedTheme}-paper`
    : (await readVariantName(variantFile())) ??
      (process.env.SKILLY_THEME === 'light' ? 'light-paper' : 'dark-paper');

if (dev) installDevReload();

const { App } = await import('./app.js');

/** Dev mode: bump the generation, then mount a fresh copy of the whole app. */
async function reload(snapshot: AppModel): Promise<void> {
  process.env.SKILLY_DEV_GEN = String(Date.now());
  const fresh = (await import('./app.js')) as typeof import('./app.js');
  const phase = snapshot.phase.type === 'busy' ? { type: 'browse' as const } : snapshot.phase;
  instance.rerender(
    <fresh.App
      configPath={configPath}
      version={version}
      dev
      onReload={reload}
      restore={{ ...snapshot, phase }}
      scopes={scopes}
    />,
  );
}

// Ask the terminal for wheel reports before the first frame, and give them back
// on the way out, including when the app dies mid-run.
process.stdout.write(MOUSE_ON);
process.on('exit', () => {
  process.stdout.write(MOUSE_OFF);
});

const instance = render(
  <App
    configPath={configPath}
    version={version}
    dev={dev}
    onReload={dev ? reload : undefined}
    scopes={scopes}
  />,
  {
    exitOnCtrlC: true,
    alternateScreen: true,
    patchConsole: false,
  },
);

await instance.waitUntilExit();
process.stdout.write(MOUSE_OFF);

function printReport(report: PreflightReport): void {
  const head = report.headLock === null ? 'no lock in HEAD' : `HEAD lock: ${report.headLock} skills`;
  console.log(`${shortenPath(report.projectPath)}  (${head})`);
  if (report.clean) {
    console.log('  clean');
    return;
  }
  for (const finding of report.findings) {
    console.log(`  ${finding.action.padEnd(9)} ${finding.path}  (${finding.code.trim() || finding.code})`);
  }
  const restore = report.findings.filter((item) => item.action === 'restore').length;
  const untracked = report.findings.filter((item) => item.action === 'untracked').length;
  const parts = [
    restore > 0 ? `${restore} to restore` : null,
    untracked > 0 ? `${untracked} untracked` : null,
  ].filter(Boolean);
  console.log(`  ${parts.join(', ')}`);
  if (restore > 0) console.log('  run: skilly preflight --fix');
  if (untracked > 0) {
    console.log('  untracked paths are left alone: use .gitignore (recommended), or skilly ignore --write');
  }
}

function printFix(report: PreflightReport, fixed: PreflightFixResult, dryRun: boolean): void {
  const prefix = dryRun ? 'would' : 'did';
  console.log(`${shortenPath(report.projectPath)}`);
  if (fixed.restored.length > 0) {
    console.log(`  ${prefix} restore ${fixed.restored.length} path(s): ${fixed.restored.join(' ')}`);
  } else {
    console.log('  nothing to restore');
  }
  for (const skip of fixed.skipped) console.log(`  not restored: ${skip.path} — ${skip.reason}`);
  const untracked = report.findings.filter((item) => item.action === 'untracked').length;
  if (untracked > 0) console.log(`  left ${untracked} untracked path(s) alone`);
}

function printIgnore(report: PreflightReport, plan: ExcludePlan, write: boolean): void {
  console.log(`${shortenPath(report.projectPath)}`);
  if (plan.error) {
    console.log(`  exclude error: ${plan.error}`);
    return;
  }
  if (plan.patterns.length === 0) {
    if (plan.changed) console.log(`  ${write ? 'removed' : 'would remove'} the stale local skilly block`);
    else console.log('  nothing untracked in the skill layer; .git/info/exclude unchanged');
    return;
  }
  if (!plan.changed) {
    console.log(`  .git/info/exclude already covers ${plan.patterns.length} pattern(s): ${plan.patterns.join(' ')}`);
    return;
  }
  console.log(`  ${write ? 'wrote' : 'would write'} ${plan.added.length} pattern(s) into the local skilly block: ${plan.added.join(' ')}`);
  console.log('  .git/info/exclude is local and untracked; .gitignore is the recommended route');
  if (!write) console.log('  run: skilly ignore --write');
}
