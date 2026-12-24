import {
  bodyAfterTypeChange,
  defaultTemplateFor,
  type ItemTemplate,
} from '../../domain/requirements/itemTemplates.ts';
import type { RequirementsStore } from './requirementsStore.ts';

/**
 * `store`, with new items starting from the team's template for their type,
 * and an item nobody has written yet taking its new type's when it is
 * converted (itemTemplates.ts).
 *
 * The text goes in with the change itself, as an argument, so it is one
 * undo step. Goes outside whatever else wraps the store. `templates` is
 * read at each change, so the store stays the same one while they change.
 */
export function withItemTemplates(
  store: RequirementsStore,
  templates: () => readonly ItemTemplate[] | undefined,
): RequirementsStore {
  const typeOf = (typeId: string) =>
    store.getSnapshot().itemTypes.find((type) => type.id === typeId);
  const bodyFor = (typeId: string) =>
    defaultTemplateFor(templates() ?? [], typeOf(typeId))?.body || undefined;
  return {
    ...store,
    addItem: (typeId, body) => store.addItem(typeId, body ?? bodyFor(typeId)),
    addChildItem: (parentId, typeId, title, body) =>
      store.addChildItem(parentId, typeId, title, body ?? bodyFor(typeId)),
    convertItemType(id, newTypeId, body) {
      const item = store.getSnapshot().items.find((i) => i.id === id);
      const type = typeOf(newTypeId);
      const next =
        body ??
        (item && type && item.typeId !== newTypeId
          ? bodyAfterTypeChange(templates() ?? [], item.body, type)
          : undefined);
      return store.convertItemType(id, newTypeId, next);
    },
  };
}
