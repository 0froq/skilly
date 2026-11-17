import { homedir } from 'node:os';
import { WriteStream } from 'node:tty';
import { useApp, useInput, useStdout, Text } from 'ink';
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { buildAddArgs, buildCheckArgs, buildUpdateArgs, type ScopeTarget } from './commands.js';
import { writeConfig } from './config.js';
import { planConsistency, type ConsistencyPlan } from './consistency.js';
import { applyConsistency, readConflictDiff } from './consistency-apply.js';
import { planCoverage } from './coverage.js';
import { applyCoveragePlan } from './coverage-apply.js';
import { agentSkillDirs, scanAgentEntries, type AgentEntryKind } from './layout.js';
import { listScopeSkills, refreshAll, type ScopeRequest } from './load.js';
import { mapPool } from './pool.js';
import {
  performBatchRemoval,
  purgeSkillDirectory,
  replaceScopeSkills,
  withRemoval,
  withScopeRefresh,
  type ScopeKey,
} from './removal.js';
import { performSync } from './sync.js';
import {
  applyCheck,
  checkableRows,
  clearCheck,
  compareSkills,
  initialModel,
  markOutdated,
  pendingCheckCount,
  selectedSkills,
  withRefresh,
  type AppModel,
  type ConsistencyView,
  type CoverageView,
  type SkillRow,
  type UpdateState,
} from './model.js';
import { MOUSE_REPORT } from './mouse.js';
import { parseCheckOutput } from './parse.js';
import { blankKey, reduceKey, type Effect, type KeyInfo, type KeyPress } from './reduce.js';
import { formatCommandLine, runSkills } from './skills-cli.js';
import { checkTargets, projectCwd, updateAllTargets } from './targets.js';
import { appendLog, firstLine, shortenPath, stripNpmNoise } from './text.js';
import { promoteKey } from './views.js';
import { Screen } from './ui.js';

/** `restore` mounts a snapshot instead of scanning again; dev reload uses it. */
export function App(props: {
  configPath: string;
  version: string;
  dev?: boolean;
  onReload?: (snapshot: AppModel) => Promise<void>;
  restore?: AppModel | null;
  /** Directories this run covers; a bare `skilly` asks for the cwd alone. */
  scopes: ScopeRequest;
}) {
  return (
    <ErrorBoundary>
      <Shell {...props} />
    </ErrorBoundary>
  );
}

function Shell(props: {
  configPath: string;
  version: string;
  dev?: boolean;
  onReload?: (snapshot: AppModel) => Promise<void>;
  restore?: AppModel | null;
  scopes: ScopeRequest;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [model, setModel] = useState<AppModel>(() =>
    props.restore
      ? // A reload mid-sweep cannot resume it: drop the progress, keep the rows.
        { ...props.restore, scan: null, notice: 'UI reloaded · scan kept' }
      : initialModel(props.configPath),
  );
  const [size, setSize] = useState(() => terminalSize(stdout));
  const modelRef = useRef(model);
  modelRef.current = model;
  const jobRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const alive = (job: number): boolean => jobRef.current === job;

  const begin = (): { job: number; signal: AbortSignal } => {
    const job = jobRef.current + 1;
    jobRef.current = job;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return { job, signal: controller.signal };
  };

  const noteChunk = (job: number, chunk: string): void => {
    if (!alive(job)) return;
    const cleaned = stripNpmNoise(chunk);
    if (!cleaned.trim()) return;
    setModel((current) => ({ ...current, logText: appendLog(current.logText, cleaned) }));
  };

  /**
   * What a sweep knows while it runs. The check starts as soon as projects are
   * discovered, so an answer can arrive before the directory it belongs to has
   * listed its skills; `answers` holds those until `mergeScope` replays them.
   */
  const checkRef = useRef<{ targets: ScopeTarget[]; answers: Map<string, string[]>; problems: string[] }>({
    targets: [],
    answers: new Map(),
    problems: [],
  });

  const scopeKeyOf = (target: { global: boolean; projectPath: string | null }): string =>
    target.global ? 'global' : (target.projectPath ?? '');

  const checkNotice = (current: AppModel, updates: Record<string, UpdateState>): string => {
    const targets = checkRef.current.targets;
    const total = checkableRows(current.skills, targets).length;
    const answered = total - pendingCheckCount(current.skills, updates, targets);
    // The denominator grows as directories land, so a running scan reports
    // answers only; the full `answered/total` appears once the list is settled.
    return current.scan ? `Checking updates… ${answered} answered` : `Checking updates… ${answered}/${total}`;
  };

  /**
   * Rows land per directory, so the list grows while the rest of the sweep is
   * still running instead of waiting behind a full screen of progress.
   */
  const mergeScope = (landed: { global: boolean; projectPath: string | null; rows: readonly SkillRow[] }): void => {
    const scope = landed.global ? 'global' : 'project';
    setModel((current) => {
      const skills = [
        ...current.skills.filter((row) => row.scope !== scope || row.projectPath !== landed.projectPath),
        ...landed.rows,
      ].sort(compareSkills);
      // This directory may already be answered: settle its rows on arrival
      // instead of leaving them spinning until the next sweep.
      const names = checkRef.current.answers.get(scopeKeyOf(landed));
      const updates = names ? applyCheck(skills, current.updates, landed, names) : current.updates;
      return { ...current, skills, updates, notice: names ? checkNotice(current, updates) : current.notice };
    });
  };

  const finishRefresh = async (job: number, signal: AbortSignal, prefix: string | null): Promise<void> => {
    if (!alive(job)) return;
    const data = await refreshAll(props.configPath, {
      signal,
      // The check needs the directories, not their skills, so it can start now.
      onProjects: (projects) => {
        if (!alive(job)) return;
        const targets: ScopeTarget[] = [
          ...(props.scopes.global ? [{ global: true, projectPath: null }] : []),
          ...projects.map((projectPath) => ({ global: false, projectPath })),
        ];
        void startCheck(targets, job, signal);
      },
      onScope: (landed) => {
        if (!alive(job)) return;
        mergeScope(landed);
      },
      onProgress: (scan) => {
        if (!alive(job)) return;
        const notice = scan.total > 0 ? `${scan.label} ${scan.completed}/${scan.total}` : scan.label;
        setModel((current) => ({ ...current, scan, notice }));
      },
    }, props.scopes);
    if (!alive(job) || data.aborted) return;
    setModel((current) => {
      const next = withRefresh(current, data);
      return {
        ...next,
        logText: current.logText || data.log,
        notice: prefix ? `${prefix} · ${next.notice}` : next.notice,
      };
    });
  };

  /**
   * A command touched these directories and knows it, so re-read only them. One
   * `list` per scope instead of the full sweep `r` runs, and the rows land in
   * place, so nothing covers the list.
   */
  const refreshScopes = async (
    job: number,
    signal: AbortSignal,
    scopes: readonly ScopeKey[],
    prefix: string,
  ): Promise<void> => {
    if (scopes.length === 0) {
      setModel((current) => ({ ...current, phase: { type: 'browse' }, notice: prefix }));
      return;
    }
    const landed = await Promise.all(
      scopes.map(async (scope) => {
        const result = await listScopeSkills({
          global: scope.global,
          cwd: scope.global ? homedir() : (scope.projectPath ?? homedir()),
          signal,
        });
        return { scope, skills: result.skills, error: result.error };
      }),
    );
    if (!alive(job)) return;
    const failed = landed.find((item) => item.error);
    // `skillsFromListResult` already names the directory it could not read.
    const notice = failed ? `${prefix} · ${failed.error}` : prefix;
    setModel((current) =>
      withScopeRefresh(
        current,
        landed.filter((item) => !item.error).map(({ scope, skills }) => ({ scope, skills })),
        notice,
      ),
    );
  };

  const runRefresh = async (): Promise<void> => {
    const { job, signal } = begin();
    // Keep the list on screen: rows replace themselves as each directory lands.
    setModel((current) => ({
      ...current,
      phase: { type: 'browse' },
      notice: 'Scanning…',
      logText: '',
      check: null,
      scan: { label: 'Finding projects', completed: 0, total: 0, current: '', found: 0 },
    }));
    await finishRefresh(job, signal, null);
  };

  const runEffect = async (effect: Effect, snapshot: AppModel): Promise<void> => {
    try {
      switch (effect.type) {
        case 'none':
          return;
        case 'quit':
          jobRef.current += 1;
          abortRef.current?.abort();
          exit();
          return;
        case 'refresh':
          await runRefresh();
          return;
        case 'check': {
          const { job, signal } = begin();
          await startCheck(checkTargets(snapshot), job, signal);
          return;
        }
        case 'update-one':
          await runUpdates(snapshot, [{ global: effect.skill.scope === 'global', projectPath: effect.skill.projectPath, names: [effect.skill.name] }], 'Updated');
          return;
        case 'update-many':
          await runUpdates(snapshot, effect.targets, 'Updated');
          return;
        case 'update-all':
          await runUpdates(snapshot, updateAllTargets(snapshot), 'Updated');
          return;
        case 'remove':
          await runRemove(effect, snapshot);
          return;
        case 'purge':
          await runPurge(effect, snapshot);
          return;
        case 'sync':
          await runSync(effect, snapshot);
          return;
        case 'add':
          await runAdd(effect);
          return;
        case 'consistency-plan':
          await openConsistencyPlan(snapshot);
          return;
        case 'conflict-open':
          await openConflict(effect.view, effect.index);
          return;
        case 'consistency-apply':
          await runConsistency(effect.view);
          return;
        case 'coverage-open':
          await openCoverage(snapshot);
          return;
        case 'coverage-apply':
          await runCoverage(effect.view);
          return;
        case 'save-config': {
          await writeConfig(props.configPath, effect.globs);
          const saved = begin();
          setModel((current) => ({
            ...current,
            phase: { type: 'browse' },
            notice: 'Scanning…',
            logText: '',
            scan: { label: 'Finding projects', completed: 0, total: 0, current: '', found: 0 },
          }));
          await finishRefresh(saved.job, saved.signal, 'Saved');
          return;
        }
        default: {
          const unreachable: never = effect;
          return unreachable;
        }
      }
    } catch (error) {
      setModel((current) => ({
        ...current,
        phase: { type: 'browse' },
        scan: null,
        notice: error instanceof Error ? error.message : 'Command failed',
      }));
    }
  };

  /**
   * `quiet` keeps the list on screen: the entry check runs while the user browses,
   * so the arrows fill in instead of a full-screen progress view.
   */
  /**
   * Ask upstream about each target. It runs beside the scan, not after it: the
   * check needs directories, and the listing needs nothing from the check, so
   * waiting for a full listing only delayed the arrows.
   */
  const startCheck = async (
    targets: readonly ScopeTarget[],
    job: number,
    signal: AbortSignal,
  ): Promise<void> => {
    if (targets.length === 0) return;
    checkRef.current = { targets: [...targets], answers: new Map(), problems: [] };
    setModel((current) => {
      // Forget the answers this sweep is replacing, so those rows spin again.
      const updates = clearCheck(current.skills, current.updates, targets);
      return { ...current, updates, check: { running: true }, notice: checkNotice(current, updates) };
    });
    // Scopes are independent, so they run together. Four at a time keeps the
    // network busy without spawning a `npx` per project all at once.
    await mapPool([...targets], 4, async (target) => {
      if (!alive(job)) return;
      const args = buildCheckArgs(target);
      const cwd = projectCwd(target, homedir());
      // Upstream answers per source, so `↑ name` lines can land long before the
      // directory is done. Each one settles its row; the rest keep spinning.
      let rest = '';
      const result = await runSkills(args, {
        cwd,
        signal,
        timeoutMs: 180_000,
        onChunk: (chunk) => {
          if (!alive(job)) return;
          rest += chunk;
          const cut = rest.lastIndexOf('\n');
          if (cut < 0) return;
          const ready = rest.slice(0, cut + 1);
          rest = rest.slice(cut + 1);
          const names = parseCheckOutput(ready).outdated;
          if (names.length === 0) return;
          setModel((current) => {
            const key = scopeKeyOf(target);
            const known = checkRef.current.answers.get(key) ?? [];
            const added = names.filter((name) => !known.includes(name));
            if (added.length > 0) checkRef.current.answers.set(key, [...known, ...added]);
            const updates = markOutdated(current.skills, current.updates, target, names);
            return { ...current, updates, notice: checkNotice(current, updates) };
          });
        },
      });
      if (!alive(job) || result.aborted) return;
      if (result.timedOut || (result.code !== 0 && result.code !== 1)) {
        checkRef.current.problems.push(firstLine(result.stderr) || `${cwd}: check failed`);
      }
      const parsed = parseCheckOutput(result.stdout);
      // Keep the verdict even for rows that have not landed yet.
      checkRef.current.answers.set(scopeKeyOf(target), parsed.outdated);
      setModel((current) => {
        // Everything this directory did not name is answered and current.
        const updates = applyCheck(current.skills, current.updates, target, parsed.outdated);
        return { ...current, updates, notice: checkNotice(current, updates) };
      });
    });
    if (!alive(job)) return;
    setModel((current) => {
      // Count what upstream named, not what is on screen: a directory can be
      // answered before its rows land.
      const outdated = [...checkRef.current.answers.values()].reduce((sum, names) => sum + names.length, 0);
      const done =
        checkRef.current.problems[0] ??
        (outdated > 0 ? `${outdated} update${outdated === 1 ? '' : 's'} available` : 'Up to date');
      return {
        ...current,
        check: { running: false },
        // Only replace the line we wrote; anything the user did meanwhile wins.
        notice: current.notice.startsWith('Checking updates') ? done : current.notice,
      };
    });
  };

  const runUpdates = async (
    _snapshot: AppModel,
    targets: ReturnType<typeof updateAllTargets>,
    okNotice: string,
  ): Promise<void> => {
    if (targets.length === 0) {
      setModel((current) => ({ ...current, phase: { type: 'browse' }, notice: 'No tracked skills to update' }));
      return;
    }
    const { job, signal } = begin();
    setModel((current) => ({ ...current, phase: { type: 'busy' }, notice: 'Updating…', logText: '' }));
    const problems: string[] = [];
    for (const target of targets) {
      if (!alive(job)) return;
      const args = buildUpdateArgs(target);
      const cwd = projectCwd(target, homedir());
      const header = `\n$ ${formatCommandLine(args, cwd)}\n`;
      noteChunk(job, header);
      const result = await runSkills(args, {
        cwd,
        signal,
        timeoutMs: 180_000,
        onChunk: (chunk) => noteChunk(job, chunk),
      });
      if (!alive(job) || result.aborted) return;
      if (result.timedOut || result.code !== 0) {
        problems.push(firstLine(result.stderr || result.stdout) || `${cwd}: update failed`);
        continue;
      }
      const listed = await listScopeSkills({
        global: target.global,
        cwd,
        signal,
      });
      if (!alive(job) || listed.error) continue;
      const scope = { global: target.global, projectPath: target.global ? null : cwd };
      const fresh = listed.skills;
      setModel((current) => {
        const updates = { ...current.updates };
        for (const row of fresh) {
          if (!target.names || target.names.includes(row.name)) updates[row.id] = 'current';
        }
        return {
          ...current,
          skills: replaceScopeSkills(current.skills, scope, fresh),
          updates,
        };
      });
    }
    if (!alive(job)) return;
    setModel((current) => ({
      ...current,
      phase: { type: 'browse' },
      scan: null,
      notice: problems[0] ?? okNotice,
    }));
  };

  const runRemove = async (effect: Extract<Effect, { type: 'remove' }>, snapshot: AppModel): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({
      ...current,
      phase: { type: 'busy' },
      scan: null,
      notice: `Removing ${effect.skills.length} skill${effect.skills.length === 1 ? '' : 's'}…`,
      logText: '',
    }));
    const outcome = await performBatchRemoval({
      skills: effect.skills,
      all: snapshot.skills,
      home: homedir(),
      signal,
    });
    if (!alive(job)) return;
    setModel((current) => withRemoval(current, outcome));
  };

  const runPurge = async (effect: Extract<Effect, { type: 'purge' }>, _snapshot: AppModel): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({
      ...current,
      phase: { type: 'busy' },
      scan: null,
      leftover: current.leftover.slice(1),
      notice: `Purging ${effect.skill.name}…`,
      logText: '',
    }));
    const purged = await purgeSkillDirectory(effect.skill, homedir());
    if (!alive(job)) return;
    if (!purged.ok) {
      setModel((current) => ({
        ...current,
        phase: { type: 'browse' },
        notice: `Purge failed: ${purged.reason}`,
        logText: `purge ${effect.skill.path ?? effect.skill.name}: ${purged.reason}`,
      }));
      return;
    }
    const result = await listScopeSkills({
      global: effect.skill.scope === 'global',
      cwd: effect.skill.scope === 'global' ? homedir() : (effect.skill.projectPath ?? homedir()),
      signal,
    });
    if (!alive(job)) return;
    setModel((current) => {
      const scope = {
        global: effect.skill.scope === 'global',
        projectPath: effect.skill.scope === 'project' ? effect.skill.projectPath : null,
      };
      const skills = result.error ? current.skills.filter((row) => row.id !== effect.skill.id) : replaceScopeSkills(current.skills, scope, result.skills);
      return withRemoval(current, {
        skills,
        notice: result.error ? `Purged ${effect.skill.name} (could not verify: ${result.error})` : `Purged ${effect.skill.name}`,
        log: `rm -rf ${purged.path}${result.error ? `\nverify failed: ${result.error}` : '\nverified: gone'}`,
        removed: true,
        calls: [],
        leftover: [],
      });
    });
  };

  const runSync = async (effect: Extract<Effect, { type: 'sync' }>, snapshot: AppModel): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({
      ...current,
      phase: { type: 'busy' },
      scan: null,
      notice: `Syncing ${effect.projectPath}…`,
      logText: '',
    }));
    const outcome = await performSync({
      target: { global: false, projectPath: effect.projectPath },
      skills: snapshot.skills,
      home: homedir(),
      signal,
    });
    if (!alive(job)) return;
    if ('error' in outcome) {
      setModel((current) => ({
        ...current,
        phase: { type: 'browse' },
        notice: `Sync failed: ${outcome.error}`,
      }));
      return;
    }
    setModel((current) => {
      const scope = { global: false, projectPath: effect.projectPath };
      return withRemoval(current, {
        skills: replaceScopeSkills(current.skills, scope, outcome.skills),
        notice: outcome.notice,
        log: outcome.log,
        removed: true,
        calls: [],
        leftover: [],
      });
    });
  };

  const dirsFor = (skill: SkillRow) =>
    agentSkillDirs({ scope: skill.scope, projectPath: skill.projectPath, home: homedir() });

  const pickedSkills = (snapshot: AppModel): SkillRow[] =>
    snapshot.marked.length > 0
      ? snapshot.skills.filter((skill) => snapshot.marked.includes(skill.id))
      : selectedSkills(snapshot);

  const openConsistencyPlan = async (snapshot: AppModel): Promise<void> => {
    const picked = pickedSkills(snapshot);
    if (picked.length === 0) {
      setModel((current) => ({ ...current, phase: { type: 'browse' }, notice: 'No skill selected for a consistency plan' }));
      return;
    }
    const { job } = begin();
    const home = homedir();
    const groups = new Map<string, SkillRow[]>();
    for (const skill of picked) {
      const key = skill.scope === 'global' ? 'global' : `project\0${skill.projectPath ?? ''}`;
      const group = groups.get(key);
      if (group) group.push(skill);
      else groups.set(key, [skill]);
    }
    const plan: ConsistencyPlan = { promotes: [], conflicts: [], dangling: [] };
    for (const group of groups.values()) {
      const first = group[0];
      if (!first) continue;
      const next = await planConsistency(group, dirsFor(first), { home });
      plan.promotes.push(...next.promotes);
      plan.conflicts.push(...next.conflicts);
      plan.dangling.push(...next.dangling);
    }
    if (!alive(job)) return;
    const scopeLabel =
      picked.every((skill) => skill.scope === 'global')
        ? 'global'
        : groups.size === 1
          ? shortenPath(picked[0]?.projectPath ?? '')
          : `${groups.size} sections`;
    if (plan.promotes.length === 0 && plan.conflicts.length === 0) {
      setModel((current) => ({
        ...current,
        phase: { type: 'browse' },
        notice:
          plan.dangling.length > 0
            ? `Consistency: ${plan.dangling.length} dangling link${plan.dangling.length === 1 ? '' : 's'}, nothing to change`
            : 'Consistency: nothing to restore',
      }));
      return;
    }
    const view: ConsistencyView = {
      plan,
      scopeLabel,
      include: plan.promotes.map((step) => promoteKey(step.skill, step.from)),
      choices: {},
      index: 0,
    };
    setModel((current) => ({ ...current, phase: { type: 'consistency', view }, notice: 'Consistency plan · dry run' }));
  };

  const openConflict = async (view: ConsistencyView, index: number): Promise<void> => {
    const step = view.plan.conflicts[index];
    if (!step) {
      setModel((current) => ({ ...current, phase: { type: 'consistency', view }, notice: 'Conflict is gone — refresh' }));
      return;
    }
    const { job } = begin();
    try {
      const diff = await readConflictDiff(step.agentPath, step.canonicalPath);
      if (!alive(job)) return;
      setModel((current) => ({ ...current, phase: { type: 'conflict', view, index, diff, error: null } }));
    } catch (error) {
      if (!alive(job)) return;
      setModel((current) => ({
        ...current,
        phase: {
          type: 'conflict',
          view,
          index,
          diff: null,
          error: error instanceof Error ? error.message : 'could not read the diff',
        },
      }));
    }
  };

  const runConsistency = async (view: ConsistencyView): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({ ...current, phase: { type: 'busy' }, notice: 'Restoring consistency…', logText: '' }));
    const outcome = await applyConsistency(view.plan, view);
    if (!alive(job)) return;
    setModel((current) => ({ ...current, logText: outcome.log }));
    const suffix = outcome.errors.length > 0 ? ` — ${outcome.errors[0]}` : '';
    await refreshScopes(job, signal, scopesOf(view.plan.promotes.map((step) => step.skill)), `${outcome.notice}${suffix}`);
  };

  const openCoverage = async (snapshot: AppModel): Promise<void> => {
    const picked = pickedSkills(snapshot);
    if (picked.length === 0) {
      setModel((current) => ({ ...current, phase: { type: 'browse' }, notice: 'No skill selected for coverage' }));
      return;
    }
    const { job } = begin();
    const scanned = await Promise.all(
      picked.map(async (skill) => ({
        skill,
        entries: await scanAgentEntries({ skillPath: skill.path, skillName: skill.name, dirs: dirsFor(skill) }),
      })),
    );
    if (!alive(job)) return;
    const order = scanned[0]?.entries.map((entry) => entry.agent) ?? [];
    const agents = order.map((agent) => ({
      agent,
      states: scanned.map((item) => item.entries.find((entry) => entry.agent === agent)?.kind ?? ('missing' as AgentEntryKind)),
    }));
    const desired = agents
      .filter((agent) => agent.states.some((state) => state === 'link' || state === 'copy'))
      .map((agent) => agent.agent);
    const view: CoverageView = { skills: picked, agents, desired, index: 0 };
    setModel((current) => ({ ...current, phase: { type: 'coverage', view }, notice: 'Coverage checklist' }));
  };

  const runCoverage = async (view: CoverageView): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({ ...current, phase: { type: 'busy' }, notice: 'Applying coverage…', logText: '' }));
    const home = homedir();
    let created = 0;
    let removed = 0;
    const notes: string[] = [];
    for (const skill of view.skills) {
      const entries = await scanAgentEntries({ skillPath: skill.path, skillName: skill.name, dirs: dirsFor(skill) });
      const plan = planCoverage(skill, entries, view.desired);
      const result = await applyCoveragePlan({ skill, plan, home });
      created += result.created.length;
      removed += result.removed.length;
      notes.push(...result.skipped, ...result.errors);
    }
    if (!alive(job)) return;
    setModel((current) => ({ ...current, logText: notes.join('\n') }));
    const summary = `Coverage: ${created} linked, ${removed} unlinked${notes.length > 0 ? ` — ${notes[0]}` : ''}`;
    await refreshScopes(job, signal, scopesOf(view.skills), summary);
  };

  const runAdd = async (effect: Extract<Effect, { type: 'add' }>): Promise<void> => {
    const { job, signal } = begin();
    setModel((current) => ({ ...current, phase: { type: 'busy' }, notice: 'Adding…', logText: '' }));
    const args = buildAddArgs(effect);
    const header = `\n$ ${formatCommandLine(args, effect.cwd)}\n`;
    noteChunk(job, header);
    const result = await runSkills(args, {
      cwd: effect.cwd,
      signal,
      timeoutMs: 180_000,
      onChunk: (chunk) => noteChunk(job, chunk),
    });
    if (!alive(job) || result.aborted) return;
    const prefix = result.code === 0 ? 'Added' : firstLine(result.stderr || result.stdout) || 'Add failed';
    const scope: ScopeKey = { global: effect.global, projectPath: effect.global ? null : effect.cwd };
    await refreshScopes(job, signal, [scope], prefix);
  };

  const refreshRef = useRef(runRefresh);
  refreshRef.current = runRefresh;
  const effectRef = useRef(runEffect);
  effectRef.current = runEffect;

  useEffect(() => {
    const terminal = stdout as WriteStream;
    const onResize = (): void => {
      setSize(terminalSize(terminal));
    };
    terminal.on('resize', onResize);
    return () => {
      terminal.off('resize', onResize);
    };
  }, [stdout]);

  useEffect(() => {
    if (props.restore) return;
    void refreshRef.current();
    return () => {
      jobRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  /** Dev mode: hand the snapshot to the loader, which mounts a fresh app. */
  const reloadUi = (): void => {
    const reload = props.onReload;
    if (!reload) return;
    reload(modelRef.current).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      setModel((current) => ({ ...current, notice: `UI reload failed: ${message}` }));
    });
  };

  /** One key, from the keyboard or from a screen that synthesised it. */
  const press = (key: KeyPress): void => {
    const result = reduceKey(modelRef.current, key);
    modelRef.current = result.model;
    setModel(result.model);
    void effectRef.current(result.effect, result.model);
  };

  useInput((input, key) => {
    const current = modelRef.current;
    if (props.dev && key.shift && input.length === 1 && input.toLowerCase() === 'r' && !takesText(current)) {
      reloadUi();
      return;
    }
    // A wheel notch arrives as one input event with no key name. Its own handler
    // on stdin reads it, so it must not also land in a query field.
    if (MOUSE_REPORT.test(input)) return;
    press(toKey(input, key));
  });

  return (
    <Screen
      model={model}
      version={props.version}
      columns={size.columns}
      rows={size.rows}
      dev={props.dev}
      onScroll={(direction) =>
        press(toKey('', direction < 0 ? { upArrow: true } : { downArrow: true }))
      }
    />
  );
}

/** Phases where a bare letter is text, so dev reload must not take it. */
function takesText(model: AppModel): boolean {
  return model.phase.type === 'filter' || model.phase.type === 'add' || model.phase.type === 'config';
}

function terminalSize(stream: NodeJS.WritableStream): { columns: number; rows: number } {
  const terminal = stream as WriteStream;
  return {
    columns: terminal.columns || 80,
    rows: terminal.rows || 24,
  };
}

function toKey(input: string, key: Partial<KeyInfo>): KeyPress {
  const base = blankKey();
  return {
    input,
    key: {
      ...base,
      upArrow: Boolean(key.upArrow),
      downArrow: Boolean(key.downArrow),
      return: Boolean(key.return),
      escape: Boolean(key.escape),
      ctrl: Boolean(key.ctrl),
      shift: Boolean(key.shift),
      tab: Boolean(key.tab),
      backspace: Boolean(key.backspace),
      delete: Boolean(key.delete),
      pageDown: Boolean(key.pageDown),
      pageUp: Boolean(key.pageUp),
      home: Boolean(key.home),
      end: Boolean(key.end),
      meta: Boolean(key.meta),
    },
  };
}

/** The directories a set of rows lives in, deduplicated. */
function scopesOf(skills: readonly SkillRow[]): ScopeKey[] {
  const seen = new Map<string, ScopeKey>();
  for (const skill of skills) {
    const scope: ScopeKey = {
      global: skill.scope === 'global',
      projectPath: skill.scope === 'project' ? skill.projectPath : null,
    };
    seen.set(scope.global ? 'global' : (scope.projectPath ?? ''), scope);
  }
  return [...seen.values()];
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error) {
      return <Text color="red">skilly crashed: {this.state.error.message}</Text>;
    }
    return this.props.children;
  }
}
