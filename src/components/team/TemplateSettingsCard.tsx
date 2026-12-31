import { useCanEdit } from '../requirements/canEditContext';
import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { TeamStore } from '../../collab/stores/teamStore';
import { useFollowingDraft } from '../../common/hooks/useFollowingDraft';
import {
  cleanTemplateName,
  isTemplateFor,
  type ItemTemplate,
  MAX_ITEM_TEMPLATES,
  MAX_TEMPLATE_BODY,
  MAX_TEMPLATE_NAME,
  starterBody,
  templatesFor,
} from '../../domain/requirements/itemTemplates';
import type {
  RequirementItemType,
  RequirementsDocument,
} from '../../domain/requirements/requirementsTypes';
import type { TeamDocument } from '../../domain/timeline/teamTypes';
import { FilterMenu } from '../requirements/FilterMenu';

interface TemplateSettingsCardProps {
  team: TeamDocument;
  teamStore: TeamStore;
  /** The open document, or the workspace's items: the types there are. */
  requirements: RequirementsDocument;
}

function TemplateRow({
  template,
  open,
  onToggle,
  onSave,
  onDelete,
}: {
  template: ItemTemplate;
  open: boolean;
  onToggle: () => void;
  onSave: (template: ItemTemplate) => void;
  onDelete: () => void;
}) {
  const canEdit = useCanEdit();
  const [name, setName] = useFollowingDraft(template.name);
  const [body, setBody] = useFollowingDraft(template.body);
  const commitName = () => {
    const next = cleanTemplateName(name);
    // It has to be called something: an emptied name goes back.
    if (!next) return setName(template.name);
    setName(next);
    if (next !== template.name) onSave({ ...template, name: next });
  };
  return (
    <li className="item-template">
      <div className="priority-level">
        <button
          type="button"
          className="item-template__toggle"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${open ? 'Close' : canEdit ? 'Edit' : 'Show'} the ${template.name} template`}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <input
          type="text"
          className="priority-level__label"
          value={name}
          readOnly={!canEdit}
          maxLength={MAX_TEMPLATE_NAME}
          aria-label={`Name of the ${template.name} template`}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <label
          className="item-template__default"
          title={`A new ${template.typeLabel} starts with this text`}
        >
          <input
            type="checkbox"
            checked={template.isDefault}
            disabled={!canEdit}
            onChange={(e) => onSave({ ...template, isDefault: e.target.checked })}
          />
          Default
        </label>
        {canEdit && (
          <button
            type="button"
            className="extra-day-chip__remove"
            onClick={onDelete}
            title="Remove this template. Items made from it keep their text."
            aria-label={`Remove the ${template.name} template`}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      {open && (
        <textarea
          className="item-template__body"
          value={body}
          readOnly={!canEdit}
          rows={10}
          maxLength={MAX_TEMPLATE_BODY}
          aria-label={`Text of the ${template.name} template`}
          placeholder="Markdown, e.g. ## Steps to reproduce"
          onChange={(e) => setBody(e.target.value)}
          onBlur={() => {
            if (body !== template.body) onSave({ ...template, body });
          }}
        />
      )}
    </li>
  );
}

/**
 * The team's templates, in the Team view's settings: what a new item of a
 * type starts with, and what else is offered while it is written
 * (itemTemplates.ts). Written when a box is left, like the settings beside it.
 */
export function TemplateSettingsCard({ team, teamStore, requirements }: TemplateSettingsCardProps) {
  const canEdit = useCanEdit();
  const templates = team.settings.itemTemplates ?? [];
  const types = requirements.itemTypes;
  const [openId, setOpenId] = useState<string | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const newType: RequirementItemType | undefined =
    types.find((type) => type.id === typeId) ??
    types.find((type) => type.id === 'bug') ??
    types.find((type) => type.isWorkable) ??
    types[0];
  const full = templates.length >= MAX_ITEM_TEMPLATES;

  const groups = types
    .map((type) => ({ key: type.id, label: type.label, templates: templatesFor(templates, type) }))
    .filter((group) => group.templates.length > 0);
  // Shared with other documents, which can have types this one lacks.
  const elsewhere = templates.filter((t) => !types.some((type) => isTemplateFor(t, type)));
  for (const template of elsewhere) {
    const label = `${template.typeLabel} (not a type here)`;
    const group = groups.find((g) => g.label === label);
    if (group) group.templates.push(template);
    else groups.push({ key: `elsewhere:${label}`, label, templates: [template] });
  }

  const add = () => {
    if (!newType || full) return;
    const existing = templatesFor(templates, newType);
    const taken = new Set(existing.map((t) => t.name));
    let name = newType.label;
    for (let n = 2; taken.has(name); n++) name = `${newType.label} ${n}`;
    const id = `template-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    teamStore.saveItemTemplate({
      id,
      name: cleanTemplateName(name),
      typeId: newType.id,
      typeLabel: newType.label,
      body: starterBody(newType.id),
      isDefault: existing.length === 0,
    });
    setOpenId(id);
  };

  return (
    <div className="settings-section-card">
      <div className="settings-section-card__header">
        <div>
          <h3>Templates</h3>
          <p>
            The text a new item starts with, by type. A type can have several: new items start with
            the default, and the others are offered while the description is being written. Changing
            a template changes no item that already exists.
          </p>
        </div>
      </div>
      <div className="settings-section-card__body">
        {groups.length === 0 && (
          <div className="extra-days__empty">No templates. New items start empty.</div>
        )}
        {groups.map((group) => (
          <section key={group.key} className="item-templates" aria-label={group.label}>
            <h4>{group.label}</h4>
            <ul>
              {group.templates.map((template) => (
                <TemplateRow
                  key={template.id}
                  template={template}
                  open={openId === template.id}
                  onToggle={() => setOpenId(openId === template.id ? null : template.id)}
                  onSave={teamStore.saveItemTemplate}
                  onDelete={() => {
                    if (window.confirm(`Remove the ${template.name} template?`)) {
                      teamStore.deleteItemTemplate(template.id);
                    }
                  }}
                />
              ))}
            </ul>
          </section>
        ))}
        {canEdit && newType && (
          <div className="priority-level-add item-template-add">
            <FilterMenu
              single
              label="Type"
              options={types.map((type) => ({ value: type.id, label: type.label }))}
              selected={[newType.id]}
              onToggle={(value) => setTypeId(value)}
              onClear={() => {}}
              clearText={null}
            />
            <button
              type="button"
              className="team-view__secondary-btn"
              disabled={full}
              title={full ? `A team can have up to ${MAX_ITEM_TEMPLATES} templates` : undefined}
              onClick={add}
            >
              <Plus size={13} /> Add Template
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
