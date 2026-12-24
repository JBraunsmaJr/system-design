/**
 * Templates: the text an item of a type starts with.
 *
 * A team setting (TeamSettings.itemTemplates), so a workspace's documents
 * and its own view share one list. A type can have several, one of them the
 * default: a new item starts with the default, and the others are offered
 * while its description is being written.
 *
 * What someone has written is never replaced. Text counts as nobody's while
 * it is blank or still exactly one of the templates; only then does
 * changing the item's type, or choosing another template, replace it.
 *
 * Pure: no React, no store.
 */
import type { RequirementItemType } from './requirementsTypes.ts';

export interface ItemTemplate {
  id: string;
  name: string;
  /**
   * The type it is for. A type a team made has an id only its own document
   * knows (`custom-1` is something else in the next one), so those are
   * matched by name, as they are when an item moves to the workspace.
   */
  typeId: string;
  typeLabel: string;
  /** Markdown. */
  body: string;
  /** What a new item of the type starts with. Read it through
   * defaultTemplateFor: two people can each choose one at once. */
  isDefault: boolean;
}

export const MAX_TEMPLATE_NAME = 60;
export const MAX_TEMPLATE_BODY = 20_000;
export const MAX_ITEM_TEMPLATES = 50;

type TypeRef = Pick<RequirementItemType, 'id' | 'label' | 'isBuiltIn'>;

const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function isTemplateFor(template: ItemTemplate, type: TypeRef): boolean {
  return type.isBuiltIn ? template.typeId === type.id : sameLabel(template.typeLabel, type.label);
}

export function templatesFor(
  templates: readonly ItemTemplate[],
  type: TypeRef | undefined,
): ItemTemplate[] {
  return type ? templates.filter((template) => isTemplateFor(template, type)) : [];
}

export function defaultTemplateFor(
  templates: readonly ItemTemplate[],
  type: TypeRef | undefined,
): ItemTemplate | undefined {
  return templatesFor(templates, type).find((template) => template.isDefault);
}

/** Whether nobody has written `body`: it is blank, or a template as it came. */
export function isUnwritten(templates: readonly ItemTemplate[], body: string): boolean {
  const text = body.trim();
  return text === '' || templates.some((template) => template.body.trim() === text);
}

/** `body` once `template` is chosen for it: in its place while nobody has
 * written it, and after it otherwise. */
export function bodyWithTemplate(
  templates: readonly ItemTemplate[],
  body: string,
  template: ItemTemplate,
): string {
  return isUnwritten(templates, body) ? template.body : `${body.trimEnd()}\n\n${template.body}`;
}

/** What an item's text becomes when it is changed to `type`, or undefined
 * when it stays as it is. */
export function bodyAfterTypeChange(
  templates: readonly ItemTemplate[],
  body: string,
  type: TypeRef,
): string | undefined {
  if (!isUnwritten(templates, body)) return undefined;
  const text = body.trim();
  // Already one of the new type's, though not its default: a choice.
  if (text && templatesFor(templates, type).some((t) => t.body.trim() === text)) return undefined;
  const next = defaultTemplateFor(templates, type)?.body ?? '';
  return next === body ? undefined : next;
}

export const cleanTemplateName = (name: string): string => name.trim().slice(0, MAX_TEMPLATE_NAME);

/**
 * The list with `template` added at the end, or changed where it is. One
 * default for each type: making this one it takes it from the others.
 */
export function withTemplateSaved(
  templates: readonly ItemTemplate[],
  template: ItemTemplate,
): ItemTemplate[] {
  const type = {
    id: template.typeId,
    label: template.typeLabel,
    isBuiltIn: !isCustomTypeId(template.typeId),
  };
  const others = templates.map((t) =>
    t.id === template.id
      ? template
      : template.isDefault && t.isDefault && isTemplateFor(t, type)
        ? { ...t, isDefault: false }
        : t,
  );
  return templates.some((t) => t.id === template.id) ? others : [...others, template];
}

/** Types a team made are `custom-n` (nextCustomTypeId in the stores). */
const isCustomTypeId = (typeId: string): boolean => typeId.startsWith('custom-');

/** One template read from a file or a peer, or null when it is not one. */
export function parseItemTemplate(raw: unknown): ItemTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, typeId, typeLabel, body, isDefault } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || typeof typeId !== 'string' || typeId === '') {
    return null;
  }
  if (typeof name !== 'string' || cleanTemplateName(name) === '') return null;
  return {
    id,
    name: cleanTemplateName(name),
    typeId,
    typeLabel: typeof typeLabel === 'string' ? typeLabel : typeId,
    body: typeof body === 'string' ? body.slice(0, MAX_TEMPLATE_BODY) : '',
    isDefault: isDefault === true,
  };
}

/** Templates read from a file. Undefined when there are none. */
export function parseItemTemplates(raw: unknown): ItemTemplate[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const byId = new Map<string, ItemTemplate>();
  for (const entry of raw) {
    const template = parseItemTemplate(entry);
    if (template && !byId.has(template.id)) byId.set(template.id, template);
    if (byId.size >= MAX_ITEM_TEMPLATES) break;
  }
  return byId.size > 0 ? [...byId.values()] : undefined;
}

/** What a new template starts with, by type: something to change rather
 * than an empty box. */
export function starterBody(typeId: string): string {
  if (typeId === 'bug') {
    return '## Steps to reproduce\n\n1. \n\n## Expected\n\n\n## Actual\n\n\n## Environment\n\n';
  }
  if (typeId === 'epic') return '## Problem\n\n\n## Outcome\n\n\n## Out of scope\n\n';
  return '## Context\n\n\n## Acceptance criteria\n\n- [ ] \n';
}
