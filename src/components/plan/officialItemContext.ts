import { createContext } from 'react';
import type { OfficialItemSource } from '../../collab/trusted/officialItemSource';

/**
 * Where an official item's history and its document are asked for
 * (OfficialItemPanel.tsx). Null where no workspace's items are followed.
 */
export const OfficialItemContext = createContext<OfficialItemSource | null>(null);
