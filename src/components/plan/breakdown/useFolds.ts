import { useCallback, useState } from 'react';

/** What was folded or unfolded by hand: the rest is as the view decides. */
export function useFolds() {
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const setOpen = useCallback((keys: string | readonly string[], isOpen: boolean) => {
    setFolds((before) => {
      const next = new Map(before);
      for (const key of typeof keys === 'string' ? [keys] : keys) next.set(key, isOpen);
      return next;
    });
  }, []);
  return { folds, setOpen };
}
