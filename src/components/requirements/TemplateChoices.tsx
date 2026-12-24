import { LayoutTemplate } from 'lucide-react';
import {
  bodyWithTemplate,
  isUnwritten,
  templatesFor,
} from '../../domain/requirements/itemTemplates';
import type { RequirementItemType } from '../../domain/requirements/requirementsTypes';
import { useItemTemplates } from './itemTemplatesContext';

/**
 * The templates for an item's type, over its description while it is being
 * written. Shows nothing for a type with none.
 */
export function TemplateChoices({
  type,
  value,
  onChange,
}: {
  type: RequirementItemType | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const all = useItemTemplates();
  const offered = templatesFor(all, type).filter((t) => t.body.trim() !== value.trim());
  if (offered.length === 0) return null;
  const replaces = isUnwritten(all, value);
  return (
    <div className="template-choices" role="group" aria-label="Templates">
      <LayoutTemplate size={12} aria-hidden="true" />
      <span>{replaces ? 'Start from' : 'Add'}</span>
      {offered.map((template) => (
        <button
          key={template.id}
          type="button"
          // Pressing it must not take the focus: leaving the text ends the edit.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(bodyWithTemplate(all, value, template))}
          title={
            replaces
              ? `Use the ${template.name} template`
              : `Add the ${template.name} template after what is written`
          }
        >
          {template.name}
        </button>
      ))}
    </div>
  );
}
