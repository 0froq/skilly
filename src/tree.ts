import type { SkillRow } from './model.js';
import { shortenPath } from './text.js';

interface Node {
  label: string;
  children: Node[];
}

function skillLabel(skill: SkillRow): string {
  const parts = [skill.name];
  if (skill.agents.length > 0) parts.push(`[${skill.agents.join(', ')}]`);
  if (skill.path) parts.push(`(${skill.path})`);
  return parts.join(' ');
}

export function renderTree(skills: readonly SkillRow[]): string {
  const globals = skills.filter((skill) => skill.scope === 'global');
  const projects = new Map<string, SkillRow[]>();
  for (const skill of skills) {
    if (skill.scope !== 'project') continue;
    const key = skill.projectPath ?? '.';
    const list = projects.get(key) ?? [];
    list.push(skill);
    projects.set(key, list);
  }

  const roots: Node[] = [];
  roots.push({
    label: `global (${globals.length})`,
    children: globals.map((skill) => ({ label: skillLabel(skill), children: [] })),
  });
  for (const [path, list] of [...projects.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    roots.push({
      label: `${shortenPath(path)} (${list.length})`,
      children: list.map((skill) => ({ label: skillLabel(skill), children: [] })),
    });
  }

  const lines: string[] = [];
  const walk = (nodes: Node[], prefix: string): void => {
    nodes.forEach((node, index) => {
      const last = index === nodes.length - 1;
      lines.push(`${prefix}${last ? '└── ' : '├── '}${node.label}`);
      walk(node.children, `${prefix}${last ? '    ' : '│   '}`);
    });
  };
  walk(roots, '');
  return lines.join('\n');
}
