import { createContext, useContext } from 'react';
import type { ItemTemplate } from '../../domain/requirements/itemTemplates';

export const NO_TEMPLATES: readonly ItemTemplate[] = [];

/** The team's templates for the items on screen (itemTemplates.ts). */
export const ItemTemplatesContext = createContext<readonly ItemTemplate[]>(NO_TEMPLATES);

export const useItemTemplates = (): readonly ItemTemplate[] => useContext(ItemTemplatesContext);
