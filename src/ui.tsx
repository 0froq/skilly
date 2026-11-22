import { Box, Text, useInput } from 'ink';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readSkillDocument } from './blurb.js';
import { listWindow, sectionSkills, type SkillListEntry } from './groups.js';
import { renderMarkdown, type MdLine } from './markdown.js';
import { FOOTER, KEY_HELP, MARK_HELP } from './help.js';
import {
  checkPending,
  listEntries,
  rewritesLock,
  scrollStart,
  selectedEntry,
  selectedSkill,
  selectedSkills,
  visibleSkills,
  type AppModel,
  type SkillRow,
} from './model.js';
import { removalTargets } from './reduce.js';
import { scopeChoices } from './targets.js';
import {
  clipEnd,
  clipStart,
  displayWidth,
  lastLine,
  padTo,
  shortenPath,
  stripNpmNoise,
  tailLines,
  wrapText,
} from './text.js';
import { onPane, parseWheel, type Pane, type Wheel } from './mouse.js';
import { CURRENT, LIG, sectionPulse } from './theme.js';
import {
  agentStateColor,
  agentStateLabel,
  conflictKey,
  declaredDetail,
  gitCodeLabel,
  gitTrackedNote,
  healthColor,
  promoteKey,
  removeConfirmationLines,
  updateConfirmation,
  updateDetail,
  updateMark,
} from './views.js';

export interface ScreenProps {
  model: AppModel;
  version: string;
  columns: number;
  rows: number;
  dev?: boolean;
  /**
   * One notch of the wheel over the list. It moves the cursor, so it is sent as a
   * direction rather than as `j`/`k`: those are text while a field has the keys.
   */
  onScroll?: (direction: -1 | 1) => void;
}

export function Screen(props: ScreenProps) {
  const phase = props.model.phase.type;
  switch (phase) {
    case 'help':
      return <HelpScreen {...props} />;
    case 'config':
      return <ConfigScreen {...props} />;
    case 'add':
      return <AddScreen {...props} />;
    case 'consistency':
      return <ConsistencyScreen {...props} />;
    case 'conflict':
      return <ConflictScreen {...props} />;
    case 'coverage':
      return <CoverageScreen {...props} />;
    case 'log':
      return <LogScreen {...props} />;
    case 'busy':
    case 'browse':
    case 'filter':
    case 'confirm-remove':
    case 'confirm-purge':
    case 'confirm-sync':
    case 'confirm-update':
      return <BrowseScreen {...props} />;
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

function HelpScreen(props: ScreenProps) {
  return (
    <Frame {...props} title="Help">
      <Text>skilly shells out to npx skills. Installs stay symlinked; --copy is never passed.</Text>
      <Text> </Text>
      {KEY_HELP.map((item) => (
        <Text key={item.keys}>
          <Text color={LIG.accent}>{padTo(item.keys, 11)}</Text>
          {item.label}
        </Text>
      ))}
      {props.dev ? (
        <Text>
          <Text color={LIG.accent}>{'R'.padEnd(10)}</Text>
          Reload every src module from disk and keep the current state (dev mode)
        </Text>
      ) : null}
      <Text> </Text>
      <Text color="gray">marks</Text>
      {MARK_HELP.map((item) => (
        <Text key={item.keys}>
          <Text color={LIG.accent}>{padTo(item.keys, 11)}</Text>
          {item.label}
        </Text>
      ))}
      <Text> </Text>
      <Text color="gray">esc close · q quit</Text>
    </Frame>
  );
}

function ConfigScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const phase = props.model.phase;
  if (phase.type !== 'config') return null;
  return (
    <Frame {...props} title="Project globs">
      <Text color="gray">{props.model.configPath}</Text>
      <Text> </Text>
      {props.model.globs.length === 0 ? <Text color="gray">none yet</Text> : null}
      {props.model.globs.map((glob, index) => (
        <Text key={`${glob}:${index}`} color={index === phase.index ? LIG.accent : undefined}>
          {index === phase.index ? '› ' : '  '}
          {glob}
        </Text>
      ))}
      {phase.draft !== null ? <Text color="yellow">new: {phase.draft}</Text> : null}
      <Text> </Text>
      <Text color="gray">a add · x delete · j/k move · esc save and reload</Text>
    </Frame>
  );
}

function AddScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const phase = props.model.phase;
  if (phase.type !== 'add') return null;
  const choices = scopeChoices(props.model.projects);
  const windowHeight = Math.max(3, props.rows - 12);
  const start = scrollStart(phase.scopeIndex, choices.length, windowHeight);
  const visible = choices.slice(start, start + windowHeight);
  return (
    <Frame {...props} title="Add skill">
      <Text color="gray">Symlink install. skilly does not pass --copy.</Text>
      <Field label="source" active={phase.step === 'source'} value={phase.source} hint="owner/repo or URL" />
      <Field label="skill" active={phase.step === 'skill'} value={phase.skill} hint="name, or * for all" />
      <Field label="agents" active={phase.step === 'agents'} value={phase.agents} hint="cursor claude-code, or *" />
      <Text> </Text>
      <Text color={phase.step === 'scope' ? LIG.accent : 'gray'}>scope</Text>
      {visible.map((choice, offset) => {
        const index = start + offset;
        const label = choice.kind === 'global' ? 'global (~/.agents/skills)' : shortenPath(choice.path);
        const selected = index === phase.scopeIndex;
        return (
          <Text key={choice.kind === 'global' ? 'global' : choice.path} color={selected ? LIG.accent : undefined}>
            {selected ? '› ' : '  '}
            {label}
          </Text>
        );
      })}
      <Text> </Text>
      <Text color="gray">enter next · esc back</Text>
      <Text color="gray">{clipEnd(props.model.notice, props.columns - 2)}</Text>
    </Frame>
  );
}

function Field(props: { label: string; active: boolean; value: string; hint: string }) {
  const shown = props.value.length > 0 ? props.value : props.hint;
  return (
    <Text color={props.active ? LIG.accent : undefined}>
      {props.active ? '› ' : '  '}
      {props.label.padEnd(8)}
      <Text color={props.value.length > 0 ? undefined : 'gray'}>{shown}</Text>
    </Text>
  );
}

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/** Ticks only while `active`, so an idle list does not repaint ten times a second. */
function useSpinner(active = true): string {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setFrame((current) => (current + 1) % SPINNER.length);
    }, 80);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return SPINNER[frame] ?? '⠋';
}

const PULSE_STEP_MS = 50;
const PULSE_STEPS = 40;

/**
 * One breath of the section bar, 0..1, while `active`. A directory under the
 * cursor lights its rows and dims them again, which no static grey can say
 * apart from a row the user marked by hand.
 */
function usePulse(active: boolean): number | null {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!active) {
      setFrame(0);
      return;
    }
    const timer = setInterval(() => {
      setFrame((current) => (current + 1) % PULSE_STEPS);
    }, PULSE_STEP_MS);
    return () => {
      clearInterval(timer);
    };
  }, [active]);
  return active ? frame / PULSE_STEPS : null;
}

/**
 * Wheel notches, straight off stdin: Ink resolves the SGR report into a single
 * input event with no key name, so it can only be read here. Every subscriber
 * sees every notch and decides from the pane rectangle whether it owns it.
 */
function useWheel(onWheel: (wheel: Wheel) => void): void {
  const latest = useRef(onWheel);
  latest.current = onWheel;
  useEffect(() => {
    const listener = (chunk: Buffer | string): void => {
      for (const wheel of parseWheel(chunk.toString())) latest.current(wheel);
    };
    process.stdin.on('data', listener);
    return () => {
      process.stdin.off('data', listener);
    };
  }, []);
}

function ConsistencyScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const phase = props.model.phase;
  if (phase.type !== 'consistency') return null;
  const { view } = phase;
  const promotes = view.plan.promotes;
  const conflicts = view.plan.conflicts;
  const dangling = view.plan.dangling;
  const width = Math.max(20, props.columns - 4);
  const included = new Set(view.include);
  const lines = Math.max(4, props.rows - 12);
  const total = promotes.length + conflicts.length;
  const start = scrollStart(view.index, total, lines);
  const end = Math.min(total, start + lines);
  const promoteRows: ReactNode[] = [];
  const conflictRows: ReactNode[] = [];

  for (let i = start; i < end; i += 1) {
    const focused = i === view.index;
    if (i < promotes.length) {
      const step = promotes[i]!;
      const checked = included.has(promoteKey(step.skill, step.from));
      promoteRows.push(
        <Text key={`p:${promoteKey(step.skill, step.from)}`} wrap="truncate" color={focused ? LIG.accent : undefined}>
          {focused ? '› ' : '  '}
          {checked ? '[x] ' : '[ ] '}
          {clipEnd(`${step.skill.name}  ${shortenPath(step.from)} → ${shortenPath(step.to)}`, width - 5)}
        </Text>,
      );
      continue;
    }
    const step = conflicts[i - promotes.length]!;
    const key = conflictKey(step.skill, step.agentPath);
    const choice = view.choices[key] ?? 'skip';
    const label = choice === 'upstream' ? 'upstream' : choice === 'local' ? 'local copy' : 'skip';
    conflictRows.push(
      <Text key={`c:${key}`} wrap="truncate" color={focused ? LIG.accent : undefined}>
        {focused ? '› ' : '  '}
        {clipEnd(`! ${step.skill.name}  ${choice === 'skip' ? 'needs a decision' : label}  (enter)`, width - 3)}
      </Text>,
    );
  }

  return (
    <Frame {...props} title="Consistency plan · dry run">
      <Text color="gray" wrap="truncate">
        {view.scopeLabel} · {promotes.length} promote · {conflicts.length} conflict · nothing has run yet
      </Text>
      <Text> </Text>
      <Text bold color={LIG.accent}>promote orphans</Text>
      {promotes.length === 0 ? <Text color="gray">  none</Text> : null}
      {promoteRows}
      <Text> </Text>
      <Text bold color={LIG.accent}>conflicts, need a decision</Text>
      {conflicts.length === 0 ? <Text color="gray">  none</Text> : null}
      {conflictRows}
      {dangling.length > 0 ? (
        <Text color="gray" wrap="truncate">
          {'  '}{dangling.length} dangling link{dangling.length === 1 ? '' : 's'} reported, not rewritten
        </Text>
      ) : null}
      <Text> </Text>
      <Text color="gray" wrap="truncate">
        space include · enter decide a conflict · a apply chosen steps · esc back
      </Text>
    </Frame>
  );
}

function ConflictScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const phase = props.model.phase;
  if (phase.type !== 'conflict') return null;
  const step = phase.view.plan.conflicts[phase.index];
  if (!step) return null;
  const key = conflictKey(step.skill, step.agentPath);
  const choice = phase.view.choices[key] ?? 'skip';
  const width = Math.max(20, props.columns - 4);
  const diffRows = Math.max(3, props.rows - 13);
  const diff = phase.diff?.rows.slice(0, diffRows) ?? [];
  return (
    <Frame {...props} title={`Conflict · ${step.skill.name}`}>
      <Text wrap="truncate">agent <Text color="gray">{clipEnd(shortenPath(step.agentPath), width - 7)}</Text></Text>
      <Text wrap="truncate">canonical <Text color="gray">{clipEnd(shortenPath(step.canonicalPath), width - 11)}</Text></Text>
      <Text color={step.hasSource ? 'green' : 'yellow'}>
        {step.hasSource ? 'upstream source available' : 'no upstream source — pick a side from the diff'}
      </Text>
      <Text color="gray">{`choice: ${choice}`}</Text>
      <Text> </Text>
      {phase.error ? <Text color="red">{clipEnd(phase.error, width)}</Text> : null}
      {phase.diff ? (
        <>
          <Text color={LIG.accent} wrap="truncate">
            {clipEnd(`${phase.diff.leftLabel}  |  ${phase.diff.rightLabel}`, width)}
          </Text>
          {diff.map((row, index) => (
            <Text key={index} wrap="truncate">
              <Text color="gray">{clipEnd(row.left, Math.floor(width / 2)).padEnd(Math.floor(width / 2))}</Text>
              {clipEnd(row.right, Math.floor(width / 2))}
            </Text>
          ))}
        </>
      ) : null}
      <Text> </Text>
      <Text color="gray" wrap="truncate">
        {step.hasSource ? 'u use upstream · ' : ''}l use local copy · s skip · esc back
      </Text>
    </Frame>
  );
}

function CoverageScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const phase = props.model.phase;
  if (phase.type !== 'coverage') return null;
  const { view } = phase;
  const width = Math.max(20, props.columns - 4);
  const desired = new Set(view.desired);
  const names = view.skills.map((skill) => skill.name).join(', ');
  const start = scrollStart(view.index, view.agents.length, Math.max(3, props.rows - 10));
  const excluded = view.agents.filter((agent) => !desired.has(agent.agent) && agent.states.some((state) => state !== 'missing'));
  const copies = view.agents.filter((agent) => agent.states.includes('copy'));
  const dangling = view.agents.filter((agent) => agent.states.includes('dangling'));
  return (
    <Frame {...props} title={`Coverage · ${view.skills.length} skill${view.skills.length === 1 ? '' : 's'}`}>
      <Text color="gray" wrap="truncate">{clipEnd(names, width)}</Text>
      <Text> </Text>
      {view.agents.slice(start, start + Math.max(3, props.rows - 10)).map((agent, offset) => {
        const index = start + offset;
        const focused = index === view.index;
        const ticked = desired.has(agent.agent);
        return (
          <Text key={agent.agent} wrap="truncate" color={focused ? LIG.accent : undefined}>
            {focused ? '› ' : '  '}
            {ticked ? '[x] ' : '[ ] '}
            {agent.agent.padEnd(24)}
            <Text color={agentStateColor(agent.states)}>{agentStateLabel(agent.states)}</Text>
          </Text>
        );
      })}
      <Text> </Text>
      {copies.length > 0 ? <Text color="yellow" wrap="truncate">copy stays until a consistency replace: {copies.map((agent) => agent.agent).join(', ')}</Text> : null}
      {dangling.length > 0 ? <Text color="red" wrap="truncate">dangling links are reported, not rewritten: {dangling.map((agent) => agent.agent).join(', ')}</Text> : null}
      {excluded.length > 0 ? <Text color="gray" wrap="truncate">untick removes a link only; the canonical skill stays.</Text> : null}
      <Text color="gray" wrap="truncate">
        space tick · j/k move · a apply · esc back
      </Text>
    </Frame>
  );
}

function LogScreen(props: { model: AppModel; version: string; columns: number; rows: number }) {
  const lines = tailLines(stripNpmNoise(props.model.logText), Math.max(4, props.rows - 5));
  const hint =
    props.model.phase.type === 'log' ? 'esc back · q quit' : 'working… ctrl+c aborts';
  return (
    <Frame {...props} title={props.model.phase.type === 'log' ? 'Output' : props.model.notice}>
      {lines.length === 0 ? <Text color="gray">…</Text> : null}
      {lines.map((line, index) => (
        <Text key={`${index}:${line}`} wrap="truncate">
          {clipEnd(line, props.columns - 2)}
        </Text>
      ))}
      <Text> </Text>
      <Text color="gray">{hint}</Text>
    </Frame>
  );
}

function sameEntry(row: SkillListEntry, entry: SkillListEntry | null): boolean {
  if (!entry) return false;
  if (row.kind === 'header' && entry.kind === 'header') return row.id === entry.id;
  if (row.kind === 'skill' && entry.kind === 'skill') return row.skill.id === entry.skill.id;
  return false;
}

function BrowseScreen(props: {
  model: AppModel;
  version: string;
  columns: number;
  rows: number;
  onScroll?: (direction: -1 | 1) => void;
}) {
  const { model, columns, rows } = props;
  const stacked = columns < 76;
  // The remove confirmation is a multi-line block, so it takes rows from the body.
  const footerHeight =
    model.phase.type === 'confirm-remove'
      ? removeConfirmationLines(removalTargets(model)).length
      : model.phase.type === 'confirm-update'
        ? updateConfirmation(updateSubject(model, selectedSkill(model))).length
        : 1;
  // A floor of 6 rows here used to outgrow a short terminal, and Ink does not clip
  // a box that is taller than the space it was given: the extra rows printed
  // below the pane, without its border.
  const bodyHeight = Math.max(3, rows - 4 - (footerHeight - 1));
  const listWidth = stacked ? columns : Math.max(28, Math.min(42, Math.floor(columns * 0.36)));
  const listHeight = stacked
    ? Math.max(1, Math.min(bodyHeight - 1, Math.floor(bodyHeight * 0.5)))
    : bodyHeight;
  const visible = visibleSkills(model);
  const scanning = model.scan !== null;
  const spin = useSpinner(
    scanning || model.phase.type === 'busy' || visible.some((skill) => checkPending(model, skill)),
  );
  const entry = selectedEntry(model);
  const selected = selectedSkill(model);
  const pulse = usePulse(entry?.kind === 'header');
  const inner = Math.max(1, listHeight - 2);
  const entries = listEntries(model);
  const windowRows = listWindow(entries, model.selected, inner);
  const section = sectionSkills(entries, model.selected);
  const scope = scopeText(model);
  const marked = new Set(model.marked);
  // One cell of padding on each side of a row: the list insets the left, the width leaves the right.
  const lineWidth = Math.max(10, (stacked ? columns : listWidth) - 2);
  const detailRows = Math.max(1, (stacked ? bodyHeight - listHeight - 1 : listHeight) - 2);
  const detailColumns = Math.max(24, (stacked ? columns : columns - listWidth) - 4);
  // The header is two rows, so the panes start on the third. The wheel is routed
  // by where the pointer is, which is the only thing a hovered pane can mean.
  const listPane: Pane = stacked
    ? { top: 3, bottom: 2 + listHeight, left: 1, right: columns }
    : { top: 3, bottom: 2 + listHeight, left: 1, right: listWidth };
  const detailPane: Pane = stacked
    ? { top: 3 + listHeight, bottom: rows, left: 1, right: columns }
    : { top: 3, bottom: rows, left: listWidth + 1, right: columns };
  useWheel((wheel) => {
    if (!onPane(listPane, wheel)) return;
    props.onScroll?.(wheel.direction);
  });

  return (
    <Box flexDirection="column" width={columns} height={rows}>
      <Header model={model} version={props.version} columns={columns} scope={scope} count={visible.length} />
      <Box flexGrow={1} flexDirection={stacked ? 'column' : 'row'}>
        <Box
          width={stacked ? columns : listWidth}
          height={listHeight}
          flexShrink={0}
          flexDirection="column"
          paddingLeft={1}
        >
          {windowRows.length === 0 ? (
            <Text color="gray">{scanning ? `${spin} Scanning…` : 'No skills'}</Text>
          ) : null}
          {windowRows.map((row) => {
            const focused = sameEntry(row, entry);
            const marker = focused ? '▌' : ' ';
            if (row.kind === 'header') {
              const lockText = row.lock ? ` ${row.lock}` : '';
              const lockCells = displayWidth(lockText);
              const label = ` ${clipEnd(row.label, lineWidth - 3 - lockCells)}`;
              const fill = focused ? Math.max(0, lineWidth - 1 - displayWidth(label) - lockCells) : 0;
              return (
                <Text
                  key={row.id}
                  bold={focused}
                  inverse={focused && CURRENT.bg === undefined}
                  wrap="truncate"
                  color={LIG.accent}
                  backgroundColor={focused ? CURRENT.bg : undefined}
                >
                  {focused ? <Text color={CURRENT.fg}>{marker}</Text> : marker}
                  {label}
                  <Text color={row.lockColor ?? LIG.plain}>{lockText}</Text>
                  {fill > 0 ? ' '.repeat(fill) : ''}
                </Text>
              );
            }
            return (
              <SkillLine
                key={row.skill.id}
                skill={row.skill}
                selected={focused}
                marked={marked.has(row.skill.id)}
                width={lineWidth}
                inSection={section.has(row.skill.id)}
                outdated={model.updates[row.skill.id] === 'outdated'}
                rewritesLock={rewritesLock(row.skill)}
                spin={checkPending(model, row.skill) ? spin : null}
                pulse={pulse}
              />
            );
          })}
        </Box>
        <Box
          flexGrow={1}
          height={stacked ? undefined : bodyHeight}
          flexDirection="column"
          borderStyle="single"
          borderColor="gray"
          borderTop={stacked}
          borderBottom={false}
          borderLeft={!stacked}
          borderRight={false}
          paddingX={1}
        >
          {entry?.kind === 'header' ? (
            <SectionDetail
              label={entry.label}
              skills={selectedSkills(model)}
              rows={detailRows}
              columns={detailColumns}
            />
          ) : selected ? (
            <Detail
              skill={selected}
              model={model}
              rows={detailRows}
              columns={detailColumns}
              scrollKeys={model.phase.type !== 'filter'}
              pane={detailPane}
            />
          ) : (
            <EmptyDetail model={model} />
          )}
        </Box>
      </Box>
      <Footer model={model} columns={columns} selected={selected} spin={spin} />
    </Box>
  );
}

function SectionDetail(props: { label: string; skills: SkillRow[]; rows: number; columns: number }) {
  const declared = (value: SkillRow['declaredBy']): number =>
    props.skills.filter((skill) => skill.declaredBy === value).length;
  const committed = props.skills.filter((skill) => skill.workspace === 'tracked' || skill.workspace === 'dirty').length;
  const dirty = props.skills.filter((skill) => skill.workspace === 'dirty' || skill.workspace === 'visible').length;
  return (
    <Box flexDirection="column" height={props.rows} overflow="hidden">
      <Text bold wrap="truncate">
        {clipEnd(props.label, props.columns)}
      </Text>
      <Text color="gray" wrap="truncate">
        {props.skills.length} skills
      </Text>
      <Text> </Text>
      <Text wrap="truncate">
        <Text color="gray">{'no info  '}</Text>
        {declared(undefined)}
      </Text>
      <Text wrap="truncate">
        <Text color="gray">{'package  '}</Text>
        {declared('package')}
      </Text>
      <Text wrap="truncate">
        <Text color="gray">{'lock     '}</Text>
        {gitCodeLabel({ gitCode: props.skills[0]?.lockCode ?? null })}
      </Text>
      <Text wrap="truncate">
        <Text color="gray">{'git      '}</Text>
        {committed}
      </Text>
      <Text wrap="truncate">
        <Text color="gray">{'unclean  '}</Text>
        {dirty}
      </Text>
      <Text> </Text>
      <Text color="gray" wrap="truncate">
        space marks the section
      </Text>
      <Text color="gray" wrap="truncate">
        d remove · u update
      </Text>
    </Box>
  );
}

function Header(props: { model: AppModel; version: string; columns: number; scope: string; count: number }) {
  return (
    <Box flexDirection="column">
      <Text wrap="truncate">
        <Text bold color={LIG.accent}>
          skilly
        </Text>
        <Text color="gray"> {props.version} </Text>
        <Text color="yellow">{props.scope}</Text>
        <Text color="gray">
          {' '}
          {props.count}/{props.model.skills.length}
          {props.model.marked.length > 0 ? `  ●${props.model.marked.length}` : ''}
          {props.model.query ? `  /${props.model.query}` : ''}
        </Text>
      </Text>
      <Text color={/error|not removed|still installed|could not verify/i.test(props.model.notice) ? 'red' : 'gray'} wrap="truncate">
        {clipEnd(props.model.notice, props.columns)}
      </Text>
    </Box>
  );
}

/** The update gutter's ink: yellow when the update asks first, accent while it spins. */
function gutterColor(props: { selected: boolean; outdated: boolean; rewritesLock: boolean }): string | undefined {
  if (props.selected) return undefined;
  if (props.outdated) return props.rewritesLock ? 'yellow' : undefined;
  return LIG.accent;
}

function SkillLine(props: {
  skill: SkillRow;
  selected: boolean;
  marked: boolean;
  width: number;
  outdated: boolean;
  rewritesLock: boolean;
  spin: string | null;
  inSection: boolean;
  /** A breath, 0..1, while the cursor sits on this row's directory header. */
  pulse: number | null;
}) {
  const name = clipEnd(props.skill.name, Math.max(1, props.width - 7));
  const color = props.selected ? CURRENT.fg : healthColor(props.skill) ?? LIG.text;
  // One slot, one meaning: an answer if there is one, a spinner while not.
  const glyph = updateMark(props.outdated) || props.spin || ' ';
  // The left bar answers two questions at once: the half block says the row is
  // marked, a member of the open section, or under the cursor, and the full block
  // is only drawn when the cursor sits on a marked row, so a mark that a bulk
  // action will hit is visible without reading the background.
  const bar =
    props.marked && props.selected ? '█' : props.selected || props.marked || props.inSection ? '▌' : ' ';
  // Without a skin there is no `bg+` to paint the cursor row with, and a list you
  // cannot see the cursor in is not a list. Reverse video is the terminal's own
  // pair, so it stays right in either appearance and costs no colour of ours.
  const inverse = props.selected && CURRENT.bg === undefined;
  const barColor = props.selected
    ? CURRENT.fg
    : props.marked
      ? CURRENT.bar
      : props.inSection
        ? // Breathe, so "the cursor is on this directory" cannot be mistaken for
          // "these rows are marked".
          props.pulse === null
          ? CURRENT.bar
          : sectionPulse(props.pulse)
        : undefined;
  return (
    <Text
      wrap="truncate"
      bold={props.selected}
      inverse={inverse}
      backgroundColor={props.selected ? CURRENT.bg : undefined}
      color={color}
    >
      <Text color={barColor}>{bar}</Text>
      {'   '}
      <Text color={gutterColor(props)}>{glyph}</Text>
      {` ${padTo(name, props.width - 7)}`}
    </Text>
  );
}

/** `─ name ─────`, filled to the pane width so the name reads as a heading. */
function nameRule(name: string, width: number): string {
  const head = `─ ${name} `;
  const used = displayWidth(head);
  if (used >= width) return clipEnd(head, width);
  return head + '─'.repeat(width - used);
}

function Detail(props: {
  skill: SkillRow;
  model: AppModel;
  rows: number;
  columns: number;
  scrollKeys: boolean;
  /** Where this pane sits on the terminal, so the wheel can be routed to it. */
  pane: Pane;
}) {
  const trackedNote = gitTrackedNote(props.skill);
  const valueWidth = Math.max(8, props.columns - 10);
  const fields: Array<[string, string]> = [
    ['path', props.skill.path ? shortenPath(props.skill.path) : '—'],
    ['source', props.skill.source ?? '—'],
    ['declared', declaredDetail(props.skill)],
    ['git', gitCodeLabel(props.skill)],
    ['agents', props.skill.agents.length > 0 ? props.skill.agents.join(', ') : '—'],
    [
      'update',
      updateDetail(props.skill, props.model.updates[props.skill.id], {
        checking: checkPending(props.model, props.skill),
      }),
    ],
  ];
  const [body, setBody] = useState<string | null>(null);
  const [readState, setReadState] = useState<'loading' | 'missing' | 'ready'>('loading');
  const [offset, setOffset] = useState(0);
  // The description wraps, so it costs as many rows as it fills, plus one blank
  // row that keeps it apart from the fields below.
  const blurbLines = props.skill.blurb ? wrapText(props.skill.blurb, props.columns) : [];
  const head = [
    <Text key="rule" bold wrap="truncate">
      {nameRule(props.skill.name, props.columns)}
    </Text>,
    <Text key="gap"> </Text>,
    ...blurbLines.map((line, index) => (
      <Text key={`blurb-${index}`} color="gray">
        {line}
      </Text>
    )),
    ...(blurbLines.length > 0 ? [<Text key="blurb-gap"> </Text>] : []),
    ...fields.map(([label, value]) => (
      <Text key={label} wrap="truncate">
        <Text color="gray">{label.padEnd(8)}</Text>
        {clipEnd(value, valueWidth)}
      </Text>
    )),
    ...(trackedNote
      ? [
          <Text key="note" color="yellow" wrap="truncate">
            {clipEnd(trackedNote, props.columns)}
          </Text>,
        ]
      : []),
  ];
  // Ink does not clip a child that outgrows its box: it prints the extra rows
  // below the border. A long description used to push the fields past the pane,
  // so the rows that spilled had no left border. Trim the head here instead.
  const headRows = Math.min(head.length, props.rows);
  const labelsLeft = props.rows - headRows - 1;
  const roomy = labelsLeft >= 3;
  const bodyRows = Math.max(0, labelsLeft - (roomy ? 1 : 0));
  const rendered: MdLine[] = useMemo(
    () => (body ? renderMarkdown(body, props.columns) : []),
    [body, props.columns],
  );
  const maxOffset = Math.max(0, rendered.length - bodyRows);
  const shownOffset = Math.min(offset, maxOffset);
  const linesRef = useRef(rendered);
  const rowsRef = useRef(bodyRows);
  const maxRef = useRef(maxOffset);
  linesRef.current = rendered;
  rowsRef.current = bodyRows;
  maxRef.current = maxOffset;

  useEffect(() => {
    let cancelled = false;
    setOffset(0);
    setBody(null);
    setReadState('loading');
    void readSkillDocument(props.skill.path).then((doc) => {
      if (cancelled) return;
      if (!doc) {
        setReadState('missing');
        setBody(null);
        return;
      }
      setReadState('ready');
      setBody(doc.body);
    });
    return () => {
      cancelled = true;
    };
  }, [props.skill.id, props.skill.path]);

  useInput(
    (input) => {
      const max = Math.max(0, linesRef.current.length - rowsRef.current);
      const page = Math.max(1, rowsRef.current - 1);
      if (input === ']') setOffset((current) => Math.min(max, current + 1));
      if (input === '[') setOffset((current) => Math.max(0, current - 1));
      if (input === '}') setOffset((current) => Math.min(max, current + page));
      if (input === '{') setOffset((current) => Math.max(0, current - page));
    },
    { isActive: props.scrollKeys },
  );

  // A wheel notch is three lines everywhere else in a terminal, and a pointer
  // over this pane scrolls this pane, not the list beside it.
  useWheel((wheel) => {
    if (!props.scrollKeys || !onPane(props.pane, wheel)) return;
    setOffset((current) => Math.min(maxRef.current, Math.max(0, current + wheel.direction * 3)));
  });

  const view = rendered.slice(shownOffset, shownOffset + bodyRows);
  const bodyLabel =
    readState === 'loading'
      ? 'Reading SKILL.md…'
      : readState === 'missing'
        ? 'SKILL.md not on disk'
        : body
          ? 'SKILL.md'
          : 'No body after frontmatter';

  return (
    <Box flexDirection="column" height={props.rows} overflow="hidden">
      {head.slice(0, headRows)}
      {roomy ? <Text color="gray"> </Text> : null}
      {bodyRows > 0 ? (
        <>
          <Text color={LIG.accent} wrap="truncate">
            {bodyLabel}
            {rendered.length > bodyRows ? `  ${shownOffset + 1}–${Math.min(rendered.length, shownOffset + bodyRows)}/${rendered.length}  [ ]` : ''}
          </Text>
          {view.map((line, index) => (
            <Text key={shownOffset + index} wrap="truncate">
              {line.length === 0
                ? ' '
                : line.map((span, spanIndex) => (
                    <Text key={spanIndex} color={span.color} bold={span.bold} italic={span.italic}>
                      {span.text}
                    </Text>
                  ))}
            </Text>
          ))}
        </>
      ) : null}
    </Box>
  );
}

function EmptyDetail(props: { model: AppModel }) {
  return (
    <Box flexDirection="column">
      <Text>No skill in this view.</Text>
      <Text> </Text>
      <Text color="gray">globs</Text>
      {props.model.globs.length === 0 ? <Text color="gray"> none</Text> : null}
      {props.model.globs.map((glob) => (
        <Text key={glob}> {glob}</Text>
      ))}
      <Text color="gray">projects</Text>
      {props.model.projects.length === 0 ? <Text color="gray"> none matched</Text> : null}
      {props.model.projects.slice(0, 8).map((project) => (
        <Text key={project}> {shortenPath(project)}</Text>
      ))}
      {props.model.discoverNotes.map((note) => (
        <Text key={note} color="yellow">
          {note}
        </Text>
      ))}
    </Box>
  );
}

/** Who the update question is about: the marks, the cursor, or the whole view. */
function updateSubject(model: AppModel, selected: SkillRow | null): string {
  if (model.phase.type === 'confirm-update' && model.phase.all) return 'every skill in view';
  const marked = model.marked.length;
  if (marked > 0) return `${marked} marked skill${marked === 1 ? '' : 's'}`;
  return selected?.name ?? 'this skill';
}

function Footer(props: { model: AppModel; columns: number; selected: SkillRow | null; spin: string }) {
  if (props.model.phase.type === 'confirm-remove') {
    return (
      <Box flexDirection="column">
        {removeConfirmationLines(removalTargets(props.model)).map((line) => (
          <Text key={line} color="gray">
            {line}
          </Text>
        ))}
      </Box>
    );
  }
  if (props.model.phase.type === 'confirm-update') {
    const lines = updateConfirmation(updateSubject(props.model, props.selected));
    return (
      <Box flexDirection="column">
        {lines.map((line) => (
          <Text key={line} color="gray">
            {line}
          </Text>
        ))}
      </Box>
    );
  }
  const scan = props.model.scan;
  if (scan) {
    // The sweep reports itself in the footer, so nothing covers the list.
    const count = scan.total > 0 ? ` ${scan.completed}/${scan.total}` : '';
    const current = scan.current ? ` · ${shortenPath(scan.current)}` : '';
    const found = scan.found > 0 ? ` · ${scan.found} skills` : '';
    return (
      <Text color="gray" wrap="truncate">
        {clipEnd(`${props.spin} ${scan.label}${count}${current}${found}`, props.columns)}
      </Text>
    );
  }
  if (props.model.phase.type === 'busy') {
    // A command holds every key but `l` and quit, so only those are offered, and
    // the last line it printed keeps a slow install from looking frozen.
    const tail = lastLine(props.model.logText) || props.model.notice;
    return (
      <Text color="gray" wrap="truncate">
        {clipEnd(`${props.spin} ${tail}  l output · q quit`, props.columns)}
      </Text>
    );
  }
  let text = FOOTER;
  if (props.model.phase.type === 'filter') text = `filter: ${props.model.query}   enter apply · esc cancel`;
  if (props.model.phase.type === 'confirm-purge' && props.model.leftover[0]) {
    const rest = props.model.leftover.length > 1 ? ` (+${props.model.leftover.length - 1} more)` : '';
    text = `Delete leftover directory ${props.model.leftover[0].path}?${rest} This cannot be undone.  y purge · n keep`;
  }
  if (props.model.phase.type === 'confirm-sync' && props.selected?.projectPath) {
    text = `Install the skills ${shortenPath(props.selected.projectPath)} declares? Its lock is used as it stands, plus whatever its dependencies ship.  y sync · n cancel`;
  }
  if (props.model.phase.type === 'browse' && props.model.marked.length > 0) {
    text = `${props.model.marked.length} marked — space unmark · d remove marked · esc clears marks`;
  }
  return (
    <Text color="gray" wrap="truncate">
      {clipEnd(text, props.columns)}
    </Text>
  );
}

function Frame(props: {
  model: AppModel;
  version: string;
  columns: number;
  rows: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <Box flexDirection="column" width={props.columns} height={props.rows}>
      <Text>
        <Text bold color={LIG.accent}>
          skilly
        </Text>
        <Text color="gray"> {props.version} </Text>
        <Text>{props.title}</Text>
      </Text>
      <Box flexDirection="column" flexGrow={1}>
        {props.children}
      </Box>
    </Box>
  );
}

function scopeText(model: AppModel): string {
  switch (model.scope.kind) {
    case 'all': {
      // A single directory is not an "all" of anything, so name it: a bare
      // `skilly` covers the repo you are in and nothing else.
      const hasGlobal = model.skills.some((skill) => skill.scope === 'global');
      if (!hasGlobal && model.projects.length === 1) return clipStart(shortenPath(model.projects[0] ?? ''), 32);
      return 'all';
    }
    case 'global':
      return 'global';
    case 'project':
      return clipStart(shortenPath(model.scope.path), 32);
    default: {
      const unreachable: never = model.scope;
      return unreachable;
    }
  }
}
