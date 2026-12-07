/**
 * The architecture as a Mermaid flowchart, for the SRD's Markdown export.
 *
 * Drawn from the same components and connections the document's tables
 * list, so it needs no captured picture: it is there even when nobody has
 * opened the canvas to take one. Mermaid lays it out; positions on the
 * canvas are not carried over.
 */
import type { SrdArchitectureComponent, SrdDataContext } from './srdTypes';

/** Text inside a quoted Mermaid label. `#` first: it starts the entity
 * codes the other replacements write. Backticks would end the Markdown
 * fence the chart sits in, and start a Mermaid "markdown string". */
function label(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat
    .replace(/#/g, '#35;')
    .replace(/"/g, '#quot;')
    .replace(/`/g, "'")
    .replace(/</g, '#lt;')
    .replace(/>/g, '#gt;');
}

function shape(component: SrdArchitectureComponent, id: string, suffix: string): string {
  const text = `"${label(component.name || component.id)}"`;
  const type = component.type.toLowerCase();
  if (/database|datastore|storage|\bdb\b|cache/.test(type)) return `${id}[(${text})]${suffix}`;
  if (/queue|topic|stream|bus/.test(type)) return `${id}[[${text}]]${suffix}`;
  if (/user|actor|person|client/.test(type)) return `${id}([${text}])${suffix}`;
  return `${id}[${text}]${suffix}`;
}

/**
 * The whole architecture, or - given `focusIds` - those components and the
 * ones directly connected to them, with the focused ones marked. Returns
 * null when there is nothing to draw.
 *
 * A component that contains others (a sub-diagram, a group) becomes a
 * Mermaid subgraph. A wire that ends on a sub-diagram's boundary port is
 * drawn, dotted, to the component outside that the port stands for: the
 * wire outside the boundary says the two boxes are connected, and this one
 * says which part inside does the talking.
 */
export function mermaidFlowchart(
  architecture: SrdDataContext['architecture'],
  focusIds?: readonly string[],
): string | null {
  const byId = new Map(architecture.components.map((c) => [c.id, c]));
  const wires = architecture.connections.flatMap((c) => {
    const from = byId.has(c.from) ? c.from : c.fromPeerId;
    const to = byId.has(c.to) ? c.to : c.toPeerId;
    if (!from || !to || !byId.has(from) || !byId.has(to) || from === to) return [];
    return [{ ...c, from, to, crossesBoundary: from !== c.from || to !== c.to }];
  });

  let shown: Set<string>;
  const focused = new Set<string>();
  if (focusIds) {
    for (const id of focusIds) if (byId.has(id)) focused.add(id);
    if (focused.size === 0) return null;
    shown = new Set(focused);
    for (const wire of wires) {
      if (focused.has(wire.from)) shown.add(wire.to);
      if (focused.has(wire.to)) shown.add(wire.from);
    }
  } else {
    shown = new Set(byId.keys());
  }
  if (shown.size === 0) return null;

  // Mermaid ids are our own: a node's id may hold characters Mermaid reads
  // as syntax.
  const mermaidId = new Map<string, string>();
  for (const id of byId.keys()) if (shown.has(id)) mermaidId.set(id, `n${mermaidId.size}`);

  const parentOf = (id: string): string | undefined => {
    const parent = byId.get(id)?.parentId;
    return parent && parent !== id && shown.has(parent) ? parent : undefined;
  };
  const children = new Map<string | undefined, string[]>();
  for (const id of mermaidId.keys()) {
    const parent = parentOf(id);
    children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const isInside = (id: string, ancestor: string): boolean => {
    const seen = new Set<string>();
    for (let at = parentOf(id); at && !seen.has(at); at = parentOf(at)) {
      if (at === ancestor) return true;
      seen.add(at);
    }
    return false;
  };

  const lines = ['flowchart LR'];
  const drawn = new Set<string>();
  const draw = (id: string, depth: number) => {
    if (drawn.has(id)) return;
    drawn.add(id);
    const component = byId.get(id)!;
    const pad = '  '.repeat(depth);
    const inside = children.get(id) ?? [];
    if (inside.length === 0) {
      lines.push(pad + shape(component, mermaidId.get(id)!, focused.has(id) ? ':::linked' : ''));
      return;
    }
    lines.push(`${pad}subgraph ${mermaidId.get(id)}["${label(component.name || id)}"]`);
    for (const child of inside) draw(child, depth + 1);
    lines.push(`${pad}end`);
  };
  for (const id of children.get(undefined) ?? []) draw(id, 1);
  // Anything whose parents form a loop was reached from no root.
  for (const id of mermaidId.keys()) draw(id, 1);

  for (const wire of wires) {
    if (!shown.has(wire.from) || !shown.has(wire.to)) continue;
    // Mermaid cannot draw a wire between a subgraph and something inside it.
    if (isInside(wire.from, wire.to) || isInside(wire.to, wire.from)) continue;
    const [from, to] = wire.direction === 'reverse' ? [wire.to, wire.from] : [wire.from, wire.to];
    const arrow = wire.crossesBoundary
      ? wire.direction === 'both'
        ? '<-.->'
        : '-.->'
      : wire.direction === 'both'
        ? '<-->'
        : '-->';
    const text = wire.label || (wire.protocol !== wire.edgeType ? wire.protocol : undefined);
    lines.push(
      `  ${mermaidId.get(from)} ${arrow}${text ? `|"${label(text)}"|` : ''} ${mermaidId.get(to)}`,
    );
  }

  if (focused.size > 0) lines.push('  classDef linked stroke-width:3px,font-weight:bold');
  return lines.join('\n');
}
