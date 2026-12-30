import { useState } from 'react';

/** Runs one change at a time for a form, and keeps why the last one failed:
 * in the store's words, or `failed` when it had none. */
export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = async <Result>(
    work: () => Promise<Result>,
    failed: string,
  ): Promise<Result | null> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : failed);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, attempt };
}
