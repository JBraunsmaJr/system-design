import { useState } from 'react';

const BATCH = 50;

/**
 * How much of a long list to put on the page: a batch to begin with, and
 * another each time `showMore` is called (see ShowMore). Starts over when
 * `listKey` changes, for when it has become another list: a new search.
 *
 * What is searched, counted and sorted is the caller's whole list; this only
 * says where to stop drawing it.
 */
export function useBatches(listKey: string) {
  const [shown, setShown] = useState({ listKey, limit: BATCH });
  const limit = shown.listKey === listKey ? shown.limit : BATCH;
  return { limit, showMore: () => setShown({ listKey, limit: limit + BATCH }) };
}
