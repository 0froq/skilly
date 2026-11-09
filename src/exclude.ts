import { readFile, writeFile } from 'node:fs/promises';

const BEGIN = '# >>> skilly:local-installs >>>';
const END = '# <<< skilly:local-installs <<<';

export interface ExcludePlan {
  /** `.git/info/exclude`, or null when git could not resolve one. */
  file: string | null;
  /** Patterns skilly wants excluded. */
  patterns: string[];
  /** Patterns this run would newly add. */
  added: string[];
  /** Patterns already present outside the managed block. */
  kept: string[];
  /** True when the file content would change. */
  changed: boolean;
  /** The managed block that would be written. */
  block: string;
  error: string | null;
}

/**
 * Compute the change needed in `.git/info/exclude` for the given patterns.
 * Local-only file: never tracked, never pushed, invisible to collaborators.
 */
export async function planExclude(
  file: string | null,
  patterns: readonly string[],
): Promise<ExcludePlan> {
  const wanted = dedupe(patterns);
  if (!file) {
    return { file: null, patterns: wanted, added: [], kept: [], changed: false, block: '', error: 'no git exclude file' };
  }

  let current = '';
  let error: string | null = null;
  try {
    current = await readFile(file, 'utf8');
  } catch (cause) {
    const code = (cause as { code?: string }).code;
    if (code !== 'ENOENT') error = cause instanceof Error ? cause.message : String(cause);
  }

  const lines = current.split('\n');
  const previous = stripBlock(lines);
  const outside = new Set(previous.kept.map((line) => line.trim()));
  const present = new Set([...outside, ...previous.patterns]);
  const added = wanted.filter((pattern) => !present.has(pattern));
  const kept = wanted.filter((pattern) => present.has(pattern));
  const block = wanted.length === 0 ? '' : [BEGIN, ...wanted, END].join('\n');
  const next = render(previous.kept, block, current);
  return { file, patterns: wanted, added, kept, changed: next !== current, block, error };
}

/** Write a plan. Refuses to act when nothing would change. */
export async function applyExclude(plan: ExcludePlan): Promise<{ ok: boolean; error: string | null }> {
  if (!plan.changed || plan.error) return { ok: false, error: plan.error };
  if (!plan.file) return { ok: false, error: 'no git exclude file' };
  try {
    const current = await readFile(plan.file, 'utf8').catch(() => '');
    const previous = stripBlock(current.split('\n'));
    await writeFile(plan.file, render(previous.kept, plan.block, current), 'utf8');
    return { ok: true, error: null };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
}

function render(stripped: string[], block: string, current: string): string {
  const trimmed = stripped.join('\n').replace(/\n+$/, '');
  const parts = [trimmed, block].filter((part) => part.length > 0);
  const next = parts.join('\n');
  return next.length === 0 && current.length === 0 ? '' : next + '\n';
}

/** Split a previous managed block out, keeping every other line untouched. */
function stripBlock(lines: string[]): { kept: string[]; patterns: string[] } {
  const kept: string[] = [];
  const patterns: string[] = [];
  let inside = false;
  for (const line of lines) {
    if (line.trim() === BEGIN) {
      inside = true;
      continue;
    }
    if (line.trim() === END) {
      inside = false;
      continue;
    }
    if (inside) patterns.push(line.trim());
    else kept.push(line);
  }
  return { kept, patterns: patterns.filter((pattern) => pattern.length > 0) };
}

function dedupe(patterns: readonly string[]): string[] {
  return [...new Set(patterns.map((pattern) => pattern.trim()).filter((pattern) => pattern.length > 0))];
}
