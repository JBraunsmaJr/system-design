import { createContext, useContext } from 'react';

/**
 * Whether the person may change what is on screen. The controls that change
 * something read it: without it they show what is set and offer nothing. A
 * context because they are everywhere an item or the plan is shown.
 *
 * It decides what is offered. What is allowed is the store's business.
 */
export const CanEditContext = createContext(true);

export const useCanEdit = (): boolean => useContext(CanEditContext);
